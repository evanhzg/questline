package questline.link;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.mojang.logging.LogUtils;
import net.minecraft.commands.CommandSourceStack;
import net.minecraft.core.BlockPos;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.network.chat.Component;
import net.minecraft.network.chat.MutableComponent;
import net.minecraft.server.MinecraftServer;
import net.minecraft.resources.ResourceKey;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.level.Level;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.block.state.properties.Property;
import net.minecraft.world.phys.BlockHitResult;
import net.minecraft.world.phys.HitResult;
import net.minecraft.world.level.storage.LevelResource;
import net.neoforged.neoforge.network.PacketDistributor;
import org.slf4j.Logger;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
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
    /** A linked player's situation is looked at every 5 minutes and sent when it changed (5.9). */
    private static final long SITUATION_MINUTES = 5;
    /** The recipe export at start waits for the server to settle. */
    private static final long EXPORT_DELAY_SECONDS = 30;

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
    /** Per player, the digest of each situation kind Questline last took (5.9). */
    private final Map<UUID, Map<String, String>> situationSent = new ConcurrentHashMap<>();
    /** Players with a situation report under way. */
    private final Set<UUID> syncing = ConcurrentHashMap.newKeySet();
    /** Players Questline answered "not linked" for since they logged in: not sent again until /ql. */
    private final Set<UUID> unlinked = ConcurrentHashMap.newKeySet();
    private final AtomicBoolean exporting = new AtomicBoolean();
    /** A look for ghosts sent from the website is under way (5.16). */
    private final AtomicBoolean ghostLook = new AtomicBoolean();
    private static final long GHOST_POLL_SECONDS = 10;
    /** Per operator, the corners of the box /ql capture sends (5.11), and their dimension. */
    private final Map<UUID, Corners> corners = new ConcurrentHashMap<>();
    /** Last known Questline language ("en" or "fr") per online player, for background HUD refreshes (5.13). */
    private final Map<UUID, String> playerLangs = new ConcurrentHashMap<>();
    /** Each player's ghost (5.15). */
    private final Ghosts ghosts;
    private final Remote remote;
    private volatile ShareStore shares = new ShareStore(null);
    private volatile Path dataDir;
    private volatile MinecraftServer server;
    private ScheduledExecutorService timer;

    public LinkServer(Api api, Lang lang) {
        this.api = api;
        this.lang = lang;
        this.ghosts = new Ghosts(this, api);
        this.remote = new Remote(this, ghosts);
    }

    Ghosts ghosts() {
        return ghosts;
    }

    Remote remote() {
        return remote;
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
        dataDir = s.getWorldPath(LevelResource.ROOT).toAbsolutePath().normalize().resolve("questline_link");
        shares = new ShareStore(dataDir.resolve("share.json")).load();
        ghosts.load(dataDir.resolve("ghosts.json"));
        timer.scheduleWithFixedDelay(() -> s.execute(this::syncAll), SITUATION_MINUTES, SITUATION_MINUTES,
                TimeUnit.MINUTES);
        timer.scheduleWithFixedDelay(() -> s.execute(this::lookForGhosts), GHOST_POLL_SECONDS, GHOST_POLL_SECONDS,
                TimeUnit.SECONDS);
        if (!api.configured()) {
            LOG.info("Questline Link: no url or token in serverconfig/questline_link-server.toml; nothing is sent.");
        } else if (LinkConfig.exportRecipes()) {
            timer.schedule(() -> s.execute(() -> {
                if (exporting.compareAndSet(false, true)) export(null, false);
            }), EXPORT_DELAY_SECONDS, TimeUnit.SECONDS);
        }
    }

    public void stop() {
        flushQuietly();
        if (timer != null) timer.shutdown();
        last.clear();
        busy.clear();
        hinted.clear();
        situationSent.clear();
        syncing.clear();
        unlinked.clear();
        corners.clear();
        ghosts.stop();
        playerLangs.clear();
        server = null;
    }

    private String playerLang(ServerPlayer p) {
        String l = Lang.questlineLang(p.clientInformation().language());
        playerLangs.put(p.getUUID(), l);
        return l;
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
    void onPlayerThread(UUID id, Consumer<ServerPlayer> fn) {
        onPlayer(id, fn);
    }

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
        ghosts.login(p);
        if (!api.configured()) return;
        QuestSource.TeamDone t = quests.teamDone(p);
        UUID id = p.getUUID();
        CompletableFuture<Api.Reply> sync = t == null || t.done().isEmpty()
                ? CompletableFuture.completedFuture(null)
                : api.post("/api/minecraft/progress", Api.progressBody(t.team(), t.done(), List.of(id)));
        String l = playerLang(p);
        sync.thenCompose(r -> api.post("/api/minecraft/command", Api.commandBody("next", id, null, l)))
                .thenAccept(r -> onPlayer(id, pl -> {
                    if (r.status() == 403) {
                        unlinked.add(id);
                        if (hinted.add(id)) say(pl, "not_linked");
                    } else if (r.ok()) {
                        remember(pl, Api.nextAnswer(r.body()));
                        sync(pl, true, null);
                    }
                }));
    }

    public void logout(ServerPlayer p) {
        ghosts.logout(p);
        last.remove(p.getUUID());
        busy.remove(p.getUUID());
        situationSent.remove(p.getUUID());
        unlinked.remove(p.getUUID());
        playerLangs.remove(p.getUUID());
    }

    /** A linked player changed dimension: where they are is sent at once (5.9). */
    public void changedDimension(ServerPlayer p) {
        ghosts.changedDimension(p);
        if (api.configured() && !unlinked.contains(p.getUUID())) sync(p, false, null);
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
        api.post("/api/minecraft/command", Api.commandBody("next", id, null, playerLangs.get(id)))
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

    // Situation (5.9) -----------------------------------------------------------------------------

    /** The server shares this kind, the player did not turn it off, and it can be read here. */
    boolean shared(ServerPlayer p, String kind) {
        return LinkConfig.shares(kind) && !shares.isOff(p.getUUID(), kind)
                && (!Situation.POKEDEX.equals(kind) || CobblemonBridge.installed());
    }

    /**
     * Every few seconds (5.16): the ghosts asked for on the website for the linked players online here,
     * each placed where its player looks, as {@code /ql ghost} would.
     */
    private void lookForGhosts() {
        MinecraftServer s = server;
        if (s == null || !api.configured()) return;
        List<UUID> online = new ArrayList<>();
        for (ServerPlayer p : s.getPlayerList().getPlayers())
            if (!unlinked.contains(p.getUUID()) && online.size() < 200) online.add(p.getUUID());
        if (online.isEmpty() || !ghostLook.compareAndSet(false, true)) return;
        api.post("/api/minecraft/ghosts", Api.ghostsBody(online)).whenComplete((r, err) -> {
            ghostLook.set(false);
            if (err != null || r == null || !r.ok()) return;
            for (String[] g : Api.ghostDeliveries(r.body())) {
                UUID id;
                try {
                    id = UUID.fromString(g[0]);
                } catch (IllegalArgumentException bad) {
                    continue;
                }
                onPlayer(id, p -> ghosts.place(p, g[1], true));
            }
        });
    }

    private void syncAll() {
        MinecraftServer s = server;
        if (s == null || !api.configured()) return;
        for (ServerPlayer p : s.getPlayerList().getPlayers()) {
            if (!unlinked.contains(p.getUUID())) sync(p, false, null);
        }
    }

    /**
     * On the server thread: reads what the player shares and sends the kinds that changed since
     * Questline last took them (all of them when {@code force}), with the kinds turned off. False when
     * a report for the player is already under way. {@code after} gets Questline's answer, or null when
     * nothing changed.
     */
    private boolean sync(ServerPlayer p, boolean force, Consumer<Api.Reply> after) {
        if (!api.configured()) return false;
        UUID id = p.getUUID();
        if (!syncing.add(id)) return false;
        Situation.Delta d;
        try {
            Situation.Snapshot snap = SituationReader.read(p, shared(p, Situation.INVENTORY),
                    shared(p, Situation.DIMENSION), shared(p, Situation.POKEDEX), shared(p, Situation.RECIPES));
            Map<String, JsonElement> kinds = Situation.kinds(snap);
            d = Situation.delta(kinds, situationSent.getOrDefault(id, Map.of()), force);
        } catch (RuntimeException e) {
            syncing.remove(id);
            LOG.warn("Questline Link: reading a player's situation failed", e);
            return false;
        }
        if (d.isEmpty()) {
            syncing.remove(id);
            if (after != null) after.accept(null);
            return true;
        }
        api.postGzip("/api/minecraft/situation", Situation.body(id, p.getGameProfile().getName(), d))
                .thenAccept(r -> {
                    syncing.remove(id);
                    if (r.ok()) {
                        situationSent.computeIfAbsent(id, k -> new ConcurrentHashMap<>()).putAll(d.digests());
                    } else if (r.status() == 403) {
                        unlinked.add(id);
                    } else if (!r.unreachable()) {
                        LOG.warn("Questline Link: situation refused ({})", r.status());
                    }
                    if (after != null) after.accept(r);
                });
        return true;
    }

    // Builds in 3D (5.11) ----------------------------------------------------------------------------

    private record Corners(ResourceKey<Level> level, BlockPos a, BlockPos b) {}

    /** The block the player looks at, within 20 blocks, else the one they stand on. */
    static BlockPos target(ServerPlayer p) {
        HitResult hit = p.pick(20.0, 0f, false);
        if (hit instanceof BlockHitResult b && hit.getType() == HitResult.Type.BLOCK) return b.getBlockPos();
        return p.blockPosition().below();
    }

    /** {@code /ql capture pos1|pos2}: sets a corner of the box to send. */
    int captureCorner(ServerPlayer p, int which) {
        BlockPos pos = target(p).immutable();
        ResourceKey<Level> level = p.level().dimension();
        Corners c = corners.get(p.getUUID());
        if (c == null || !c.level().equals(level)) c = new Corners(level, null, null);
        c = which == 1 ? new Corners(level, pos, c.b()) : new Corners(level, c.a(), pos);
        corners.put(p.getUUID(), c);
        say(p, "capture.corner", which, pos.getX(), pos.getY(), pos.getZ());
        if (c.a() != null && c.b() != null) {
            Capture.Box box = box(c);
            say(p, box.tooBig() ? "capture.too_big" : "capture.box", box.sx(), box.sy(), box.sz(), Capture.SIDE);
        }
        return 1;
    }

    private static Capture.Box box(Corners c) {
        return Capture.Box.of(new int[] {c.a().getX(), c.a().getY(), c.a().getZ()},
                new int[] {c.b().getX(), c.b().getY(), c.b().getZ()});
    }

    /**
     * {@code /ql capture <build>}: reads the blocks in the box with the game's own API, on the server
     * thread, and sends them for the library build with that key. Only the owner's server is taken.
     */
    int capture(ServerPlayer p, String build) {
        if (!api.configured()) {
            say(p, "not_configured");
            return 0;
        }
        Corners c = corners.get(p.getUUID());
        if (c == null || c.a() == null || c.b() == null) {
            say(p, "capture.no_corners");
            return 0;
        }
        if (!c.level().equals(p.level().dimension())) {
            say(p, "capture.other_dimension");
            return 0;
        }
        ServerLevel level = p.serverLevel();
        BlockPos.MutableBlockPos at = new BlockPos.MutableBlockPos();
        Capture.Result r = Capture.read(build, p.getGameProfile().getName(), box(c), (x, y, z) -> {
            BlockState s = level.getBlockState(at.set(x, y, z));
            if (s.isAir()) return null;
            return new Capture.State(BuiltInRegistries.BLOCK.getKey(s.getBlock()).toString(), props(s));
        });
        if (r.error() != null) {
            say(p, r.error(), r.args());
            return 0;
        }
        UUID id = p.getUUID();
        if (!busy.add(id)) {
            say(p, "busy");
            return 0;
        }
        say(p, "capture.sending", r.blocks(), build);
        api.postGzip("/api/minecraft/structure", r.body()).thenAccept(reply -> {
            busy.remove(id);
            onPlayer(id, pl -> {
                if (reply.unreachable()) say(pl, "unreachable");
                else if (reply.status() == 401) say(pl, "refused");
                else if (reply.status() == 403) say(pl, "capture.not_owner");
                else if (reply.status() == 404) say(pl, "capture.no_build", build);
                else if (!reply.ok()) say(pl, "capture.refused", Capture.error(reply.body()));
                else say(pl, "capture.sent", r.blocks(), build);
            });
        });
        return 1;
    }

    /** A block state's properties by name, as the game writes them ("facing" = "north"). */
    private static Map<String, String> props(BlockState s) {
        Map<String, String> out = new TreeMap<>();
        for (Map.Entry<Property<?>, Comparable<?>> e : s.getValues().entrySet())
            out.put(e.getKey().getName(), valueName(e.getKey(), e.getValue()));
        return out;
    }

    @SuppressWarnings({"unchecked", "rawtypes"})
    private static String valueName(Property p, Comparable v) {
        return p.getName(v);
    }

    // Recipe export (5.9) ---------------------------------------------------------------------------

    /** A message for whoever ran a command: a player in their language, the console in English. */
    MutableComponent msgFor(CommandSourceStack src, String key, Object... args) {
        ServerPlayer p = src.getPlayer();
        String locale = p == null ? "en_us" : p.clientInformation().language();
        return Component.translatableWithFallback(cmd(key), lang.text(locale, cmd(key)), args);
    }

    /** Tells whoever ran a command, from any thread; nobody when the export started by itself. */
    void tell(CommandSourceStack src, String key, Object... args) {
        MinecraftServer s = server;
        if (src == null || s == null) return;
        s.execute(() -> src.sendSuccess(() -> msgFor(src, key, args), false));
    }

    /**
     * On the server thread: reads every recipe and item tag, then sends them in parts on a thread of
     * their own. Not sent when {@code force} is false and they equal the last export sent from this
     * world. The caller set {@link #exporting}; it is cleared when done.
     */
    private void export(CommandSourceStack src, boolean force) {
        MinecraftServer s = server;
        if (s == null) {
            exporting.set(false);
            return;
        }
        RecipeReader.Read read;
        try {
            read = RecipeReader.read(s);
        } catch (RuntimeException e) {
            exporting.set(false);
            LOG.warn("Questline Link: reading the recipes failed", e);
            tell(src, "export.failed", "read");
            return;
        }
        Thread t = new Thread(() -> {
            try {
                sendExport(src, force, read);
            } catch (RuntimeException e) {
                LOG.warn("Questline Link: the recipe export failed", e);
                tell(src, "export.failed", "error");
            } finally {
                exporting.set(false);
            }
        }, "Questline Link export");
        t.setDaemon(true);
        t.start();
    }

    private void sendExport(CommandSourceStack src, boolean force, RecipeReader.Read read) {
        List<RecipeExport.Recipe> recipes = RecipeExport.clean(read.recipes());
        List<RecipeExport.Tag> tags = RecipeExport.cleanTags(read.tags());
        String fp = RecipeExport.fingerprint(recipes, tags);
        if (!force && fp.equals(lastFingerprint())) {
            LOG.info("Questline Link: the recipes are unchanged since the last export; not sent");
            return;
        }
        String exportId = UUID.randomUUID().toString().replace("-", "");
        List<JsonObject> parts = RecipeExport.parts(exportId, fp, recipes, tags);
        tell(src, "export.sending", recipes.size(), tags.size(), parts.size());
        LOG.info("Questline Link: sending {} recipes and {} tags in {} parts", recipes.size(), tags.size(),
                parts.size());
        for (JsonObject part : parts) {
            Api.Reply r = null;
            for (int attempt = 0; attempt < 3; attempt++) {
                r = api.postGzip("/api/minecraft/recipes", part).join();
                if (!r.unreachable()) break;
                try {
                    Thread.sleep(5_000L * (attempt + 1));
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    return;
                }
            }
            if (r == null || !r.ok()) {
                int status = r == null ? 0 : r.status();
                LOG.warn("Questline Link: a recipe export part was refused ({})", status);
                tell(src, "export.failed", String.valueOf(status));
                return;
            }
        }
        saveFingerprint(fp);
        tell(src, "export.ok", recipes.size(), tags.size());
        LOG.info("Questline Link: recipe export sent");
    }

    private Path fingerprintFile() {
        Path d = dataDir;
        return d == null ? null : d.resolve("export-fingerprint.txt");
    }

    private String lastFingerprint() {
        Path f = fingerprintFile();
        try {
            return f == null ? "" : Files.readString(f, StandardCharsets.UTF_8).trim();
        } catch (IOException e) {
            return "";
        }
    }

    private void saveFingerprint(String fp) {
        Path f = fingerprintFile();
        if (f == null) return;
        try {
            Files.createDirectories(f.getParent());
            Files.writeString(f, fp, StandardCharsets.UTF_8);
        } catch (IOException e) {
            LOG.warn("Questline Link: could not keep the export's fingerprint", e);
        }
    }

    // Commands ------------------------------------------------------------------------------------

    /** {@code /ql sync}: sends everything the player shares now. */
    int syncNow(ServerPlayer p) {
        if (!api.configured()) {
            say(p, "not_configured");
            return 0;
        }
        UUID id = p.getUUID();
        boolean any = Situation.KINDS.stream().anyMatch(k -> shared(p, k));
        boolean sent = sync(p, true, r -> onPlayer(id, pl -> {
            if (r == null || r.ok()) say(pl, any ? "sync.ok" : "sync.nothing");
            else if (r.unreachable()) say(pl, "unreachable");
            else if (r.status() == 401) say(pl, "refused");
            else if (r.status() == 403) say(pl, "not_linked");
            else say(pl, "sync.failed");
        }));
        if (!sent) say(p, "busy");
        return sent ? 1 : 0;
    }

    /** {@code /ql share}: what is sent about the player, kind by kind. */
    int shareList(ServerPlayer p) {
        say(p, "share.head");
        for (String k : Situation.KINDS) {
            String state = !LinkConfig.shares(k) ? cmd("share.server_off")
                    : Situation.POKEDEX.equals(k) && !CobblemonBridge.installed() ? cmd("share.missing")
                    : shares.isOff(p.getUUID(), k) ? cmd("share.off")
                    : cmd("share.on");
            say(p, "share.line", kindName(p, k), msg(p, state));
        }
        say(p, "share.hint");
        return 1;
    }

    /** {@code /ql share <kind> on|off}: turned off, what Questline holds of it is cleared. */
    int shareSet(ServerPlayer p, String kind, boolean on) {
        if (!shares.set(p.getUUID(), kind, on)) say(p, "share.not_saved");
        if (on) say(p, "share.set_on", kindName(p, kind));
        else say(p, "share.set_off", kindName(p, kind));
        if (on && !LinkConfig.shares(kind)) say(p, "share.server_off_note");
        if (api.configured() && !unlinked.contains(p.getUUID())) sync(p, false, null);
        return 1;
    }

    private MutableComponent kindName(ServerPlayer p, String kind) {
        return msg(p, cmd("share.kind." + kind));
    }

    /** {@code /ql export}, for operators: reads and sends every recipe and tag now. */
    int exportNow(CommandSourceStack src) {
        if (!api.configured()) {
            tell(src, "not_configured");
            return 0;
        }
        if (!exporting.compareAndSet(false, true)) {
            tell(src, "export.busy");
            return 0;
        }
        tell(src, "export.started");
        export(src, true);
        return 1;
    }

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
                unlinked.remove(id);
                sync(pl, true, null);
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
        return call(p, "/api/minecraft/command", Api.commandBody("next", id, null, playerLang(p)), r -> {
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
        return call(p, "/api/minecraft/command", Api.commandBody(how, id, quest, playerLang(p)), r -> {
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
            if (s.tip() != null && !s.tip().isEmpty()) say(p, "next.tip", s.tip());
        }
        say(p, "next.book", a.done(), a.required());
    }

    int where(ServerPlayer p, String itemId, Component itemName) {
        UUID id = p.getUUID();
        return call(p, "/api/minecraft/command", Api.whereBody(id, itemId, playerLang(p)), r -> {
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
