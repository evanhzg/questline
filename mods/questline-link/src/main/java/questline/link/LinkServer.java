package questline.link;

import com.google.gson.JsonObject;
import com.mojang.logging.LogUtils;
import net.minecraft.network.chat.Component;
import net.minecraft.network.chat.MutableComponent;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerPlayer;
import net.neoforged.neoforge.network.PacketDistributor;
import org.slf4j.Logger;

import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Consumer;

import static questline.link.QuestlineLinkIds.cmd;

/**
 * The server copy of the mod: sends quest completions and advancements to Questline, answers /ql, and
 * feeds the HUD of players whose client has the mod. Calls to Questline run off the server thread;
 * their answers come back to it with {@link MinecraftServer#execute}. It never reads game memory and
 * injects nothing: it uses NeoForge's and FTB Quests' events and APIs only.
 */
public final class LinkServer {
    private static final Logger LOG = LogUtils.getLogger();
    /** How often waiting quests and advancements are sent. */
    private static final long FLUSH_SECONDS = 5;
    /** An answer to /ql ask is looked for every 15 s, for 10 minutes. */
    private static final long ASK_POLL_SECONDS = 15;
    private static final int ASK_POLLS = 40;

    private final Api api;
    private final Lang lang;
    private final Outbox outbox = new Outbox();
    private QuestSource quests = QuestSource.NONE;
    /** The last answer to next/done/skip per player: the step /ql done means, and the HUD's data. */
    private final Map<UUID, Api.NextAnswer> last = new ConcurrentHashMap<>();
    /** Players with a call to Questline under way, so a second /ql waits for the first. */
    private final Set<UUID> busy = ConcurrentHashMap.newKeySet();
    /** Players told once, since the server started, that they are not linked. */
    private final Set<UUID> hinted = ConcurrentHashMap.newKeySet();
    private volatile MinecraftServer server;
    private ScheduledExecutorService timer;

    public LinkServer(Api api, Lang lang) {
        this.api = api;
        this.lang = lang;
    }

    void useQuests(QuestSource source) {
        this.quests = source;
    }

    public void start(MinecraftServer s) {
        server = s;
        timer = Executors.newSingleThreadScheduledExecutor(r -> {
            Thread t = new Thread(r, "Questline Link");
            t.setDaemon(true);
            return t;
        });
        timer.scheduleWithFixedDelay(this::flushQuietly, FLUSH_SECONDS, FLUSH_SECONDS, TimeUnit.SECONDS);
        if (!api.configured())
            LOG.info("Questline Link: no url or token in serverconfig/questline_link-server.toml; nothing is sent.");
    }

    public void stop() {
        flushQuietly();
        if (timer != null) timer.shutdown();
        last.clear();
        busy.clear();
        hinted.clear();
        server = null;
    }

    // Messages ------------------------------------------------------------------------------------

    /** A message in the player's language, as a translatable component with the server's text as fallback. */
    MutableComponent msg(ServerPlayer p, String key, Object... args) {
        return Component.translatableWithFallback(key, lang.text(p.clientInformation().language(), key), args);
    }

    void say(ServerPlayer p, String key, Object... args) {
        p.sendSystemMessage(msg(p, cmd(key), args));
    }

    /** Runs on the server thread for the player if they are still online. */
    private void onPlayer(UUID id, Consumer<ServerPlayer> fn) {
        MinecraftServer s = server;
        if (s == null) return;
        s.execute(() -> {
            ServerPlayer p = s.getPlayerList().getPlayer(id);
            if (p != null) fn.accept(p);
        });
    }

    // Events from the game ------------------------------------------------------------------------

    void questCompleted(String team, String questId, Collection<ServerPlayer> online) {
        if (online.isEmpty()) return; // Sent with the next login's sync.
        outbox.addQuests(team, List.of(questId), online.stream().map(ServerPlayer::getUUID).toList());
    }

    void taskCompleted(Collection<ServerPlayer> online) {
        for (ServerPlayer p : online) {
            Api.NextAnswer a = last.get(p.getUUID());
            if (a != null) pushHud(p, a);
        }
    }

    public void advancement(ServerPlayer p, String id) {
        if (api.configured() && LinkConfig.advancements())
            outbox.addAdvancement(new Outbox.Advancement(p.getUUID(), id, Instant.now().toString()));
    }

    /** On login: the team's whole book is sent once (it fills any gap), then the HUD gets its step. */
    public void login(ServerPlayer p) {
        if (!api.configured()) return;
        QuestSource.TeamDone t = quests.teamDone(p);
        UUID id = p.getUUID();
        CompletableFuture<Api.Reply> sync = t == null || t.done().isEmpty()
                ? CompletableFuture.completedFuture(null)
                : api.post("/api/minecraft/progress", Api.progressBody(t.team(), t.done(), List.of(id)));
        sync.thenCompose(r -> api.post("/api/minecraft/command", Api.commandBody("next", id, null)))
                .thenAccept(r -> onPlayer(id, pl -> {
                    if (r.status() == 403) {
                        if (hinted.add(id)) say(pl, "not_linked");
                    } else if (r.ok()) {
                        remember(pl, Api.nextAnswer(r.body()));
                    }
                }));
    }

    public void logout(ServerPlayer p) {
        last.remove(p.getUUID());
        busy.remove(p.getUUID());
    }

    private void flushQuietly() {
        try {
            flush();
        } catch (RuntimeException e) {
            LOG.warn("Questline Link: sending failed", e);
        }
    }

    private void flush() {
        if (!api.configured() || outbox.isEmpty()) return;
        for (Outbox.QuestBatch b : outbox.drainQuests()) {
            api.post("/api/minecraft/progress", Api.progressBody(b.team(), b.done(), b.players()))
                    .thenAccept(r -> {
                        if (r.unreachable()) outbox.retry(b);
                        else if (r.ok()) for (UUID id : b.players()) refresh(id);
                        else LOG.warn("Questline Link: progress refused ({})", r.status());
                    });
        }
        List<Outbox.Advancement> adv = outbox.drainAdvancements();
        if (!adv.isEmpty()) {
            api.post("/api/minecraft/events", Api.eventsBody(adv)).thenAccept(r -> {
                if (r.unreachable()) outbox.retry(adv);
                else if (!r.ok()) LOG.warn("Questline Link: advancements refused ({})", r.status());
            });
        }
    }

    /** Asks for the player's next step again, for the HUD, without a chat message. */
    private void refresh(UUID id) {
        api.post("/api/minecraft/command", Api.commandBody("next", id, null))
                .thenAccept(r -> {
                    if (r.ok()) onPlayer(id, p -> remember(p, Api.nextAnswer(r.body())));
                });
    }

    private void remember(ServerPlayer p, Api.NextAnswer a) {
        last.put(p.getUUID(), a);
        pushHud(p, a);
    }

    private void pushHud(ServerPlayer p, Api.NextAnswer a) {
        if (!p.connection.hasChannel(HudPayload.TYPE)) return;
        Api.Step s = a.step();
        HudPayload payload = s == null
                ? new HudPayload("", "", "", -1, a.done(), a.required())
                : new HudPayload(s.quest(), s.title(), s.chapter(), quests.questPercent(p, s.quest()),
                        a.done(), a.required());
        PacketDistributor.sendToPlayer(p, payload);
    }

    // Commands ------------------------------------------------------------------------------------

    /**
     * Sends a call for the player, unless one is under way, and handles the answers every command
     * shares (not set up, unreachable, token refused, not linked). Returns 1 when sent.
     */
    private int call(ServerPlayer p, String path, JsonObject body, Consumer<Api.Reply> onReply) {
        if (!api.configured()) {
            say(p, "not_configured");
            return 0;
        }
        UUID id = p.getUUID();
        if (!busy.add(id)) {
            say(p, "busy");
            return 0;
        }
        api.post(path, body).thenAccept(r -> {
            busy.remove(id);
            onPlayer(id, pl -> {
                if (r.unreachable()) say(pl, "unreachable");
                else if (r.status() == 401) say(pl, "refused");
                else if (r.status() == 403) say(pl, "not_linked");
                else onReply.accept(r);
            });
        });
        return 1;
    }

    int link(ServerPlayer p, String code) {
        UUID id = p.getUUID();
        int sent = call(p, "/api/minecraft/link", Api.linkBody(code, id, p.getGameProfile().getName()), r -> {
            ServerPlayer pl = online(id);
            if (pl == null) return;
            if (r.ok()) {
                say(pl, "link.ok");
                QuestSource.TeamDone t = quests.teamDone(pl);
                if (t != null && !t.done().isEmpty()) outbox.addQuests(t.team(), t.done(), List.of(id));
                refresh(id);
            } else {
                say(pl, "link.bad");
            }
        });
        if (sent == 1) say(p, "link.sent");
        return sent;
    }

    int next(ServerPlayer p) {
        UUID id = p.getUUID();
        return call(p, "/api/minecraft/command", Api.commandBody("next", id, null), r -> {
            ServerPlayer pl = online(id);
            if (pl == null) return;
            if (r.status() == 404) {
                say(pl, "no_book");
                return;
            }
            Api.NextAnswer a = Api.nextAnswer(r.body());
            remember(pl, a);
            showNext(pl, a);
        });
    }

    /** {@code done} or {@code skip}: on the step the player was last shown, or the next one. */
    int mark(ServerPlayer p, String how) {
        UUID id = p.getUUID();
        Api.NextAnswer seen = last.get(id);
        String quest = seen != null && seen.step() != null ? seen.step().quest() : null;
        return call(p, "/api/minecraft/command", Api.commandBody(how, id, quest), r -> {
            ServerPlayer pl = online(id);
            if (pl == null) return;
            if (r.status() == 404) {
                say(pl, "no_book");
                return;
            }
            Api.NextAnswer a = Api.nextAnswer(r.body());
            if (a.changed() == null) say(pl, how + ".none");
            else say(pl, how + ".ok", a.changed().title());
            remember(pl, a);
            showNext(pl, a);
        });
    }

    private void showNext(ServerPlayer p, Api.NextAnswer a) {
        Api.Step s = a.step();
        if (s == null) {
            say(p, "next.none");
        } else {
            say(p, "next.step", s.title(), s.chapter());
            if (!s.tasks().isEmpty()) say(p, "next.tasks", String.join(", ", s.tasks()));
        }
        say(p, "next.book", a.done(), a.required());
    }

    int where(ServerPlayer p, String itemId, Component itemName) {
        UUID id = p.getUUID();
        return call(p, "/api/minecraft/command", Api.whereBody(id, itemId), r -> {
            ServerPlayer pl = online(id);
            if (pl == null) return;
            if (r.status() == 404) {
                say(pl, "no_book");
                return;
            }
            List<Api.WhereHit> hits = Api.whereHits(r.body());
            if (hits.isEmpty()) {
                say(pl, "where.none", itemName);
                return;
            }
            say(pl, "where.head", itemName);
            for (Api.WhereHit h : hits) {
                Object title = h.done() ? msg(pl, cmd("where.done"), h.title()) : h.title();
                say(pl, h.asTask() ? "where.task" : "where.reward", title, h.chapter());
            }
        });
    }

    int ask(ServerPlayer p, String question) {
        UUID id = p.getUUID();
        String l = Lang.questlineLang(p.clientInformation().language());
        return call(p, "/api/minecraft/command", Api.askBody(id, question, l), r -> {
            ServerPlayer pl = online(id);
            if (pl == null) return;
            if (r.status() == 429) {
                say(pl, "ask.too_many");
                return;
            }
            String run = r.body().has("run") ? r.body().get("run").getAsString() : "";
            if (!r.ok() || run.isEmpty()) {
                say(pl, "ask.failed");
                return;
            }
            say(pl, "ask.sent");
            pollAnswer(id, run, new AtomicInteger());
        });
    }

    private void pollAnswer(UUID id, String run, AtomicInteger tries) {
        ScheduledExecutorService t = timer;
        if (t == null || t.isShutdown()) return;
        t.schedule(() -> api.get(Api.askPath(run, id)).thenAccept(r -> {
            Api.AskAnswer a = r.ok() ? Api.askAnswer(r.body()) : null;
            if (a != null && a.state() == Api.AskState.DONE) {
                onPlayer(id, p -> say(p, "ask.answer", Component.literal(a.answer())));
            } else if (a != null && a.state() == Api.AskState.FAILED || r.status() == 404) {
                onPlayer(id, p -> say(p, "ask.failed"));
            } else if (tries.incrementAndGet() < ASK_POLLS) {
                pollAnswer(id, run, tries);
            } else {
                onPlayer(id, p -> say(p, "ask.late"));
            }
        }), ASK_POLL_SECONDS, TimeUnit.SECONDS);
    }

    private ServerPlayer online(UUID id) {
        MinecraftServer s = server;
        return s == null ? null : s.getPlayerList().getPlayer(id);
    }
}
