package questline.link;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import net.minecraft.ChatFormatting;
import net.minecraft.core.BlockPos;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.network.chat.ClickEvent;
import net.minecraft.network.chat.Component;
import net.minecraft.network.chat.HoverEvent;
import net.minecraft.network.chat.MutableComponent;
import net.minecraft.resources.ResourceKey;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.level.Level;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.level.block.state.properties.Property;
import net.neoforged.neoforge.network.PacketDistributor;

import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Ghost structures (5.15): one ghost per player, a library build placed as a guide. {@code /ql ghost}
 * fetches the build's structure from Questline (shared game data, any server token), places it where the
 * player looks, and lets them turn, move, hide or remove it. Once a second the server checks each ghost
 * against the world; when every block is in place, the ghost is gone. How a ghost is drawn is the
 * {@link View}'s job, so nothing here touches the world.
 */
final class Ghosts {
    /** Draws a player's ghost, or takes it away. Only that player ever sees it. */
    interface View {
        void show(ServerPlayer p, Ghost g, Ghost.Progress progress);

        void clear(ServerPlayer p);
    }

    /** A placed ghost, in the dimension it was placed in. */
    record Live(ResourceKey<Level> level, Ghost ghost) {}

    /** How often the ghosts are checked against the world, in server ticks. */
    static final int CHECK_TICKS = 20;

    private final LinkServer link;
    private final Api api;
    private final Map<UUID, Live> live = new ConcurrentHashMap<>();
    /** Each player's builder storage, linked to their ghost. */
    private final Map<UUID, Builder> builders = new ConcurrentHashMap<>();
    /** Players told once that they need the client mod to see ghosts. */
    private final java.util.Set<UUID> hinted = ConcurrentHashMap.newKeySet();
    private volatile GhostStore store;
    private volatile View view = new View() {
        @Override
        public void show(ServerPlayer p, Ghost g, Ghost.Progress progress) {
            if (p.connection.hasChannel(GhostPayload.TYPE)) PacketDistributor.sendToPlayer(p, GhostPayload.of(g));
            else if (hinted.add(p.getUUID())) link.say(p, "ghost.need_client");
        }

        @Override
        public void clear(ServerPlayer p) {
            if (p.connection.hasChannel(GhostPayload.TYPE)) PacketDistributor.sendToPlayer(p, GhostPayload.NONE);
        }
    };
    private int ticks;

    Ghosts(LinkServer link, Api api) {
        this.link = link;
        this.api = api;
    }

    void useView(View v) {
        view = v;
    }

    Live of(UUID id) {
        return live.get(id);
    }

    // --- Commands -------------------------------------------------------------------------------------

    /** {@code /ql ghost}: the builds of the player's current walkthrough step, to click. */
    int suggest(ServerPlayer p) {
        if (!api.configured()) {
            link.say(p, "not_configured");
            return 0;
        }
        UUID id = p.getUUID();
        api.get("/api/minecraft/builds?player=" + id).thenAccept(r -> link.onPlayerThread(id, pl -> {
            if (r.unreachable()) link.say(pl, "unreachable");
            else if (r.status() == 403) link.say(pl, "not_linked");
            else if (!r.ok() || r.body() == null) link.say(pl, "ghost.none_here");
            else {
                List<String[]> builds = new ArrayList<>();
                if (r.body().has("builds"))
                    for (JsonElement e : r.body().getAsJsonArray("builds")) {
                        JsonObject b = e.getAsJsonObject();
                        builds.add(new String[]{b.get("key").getAsString(), b.get("title").getAsString()});
                    }
                if (builds.isEmpty()) {
                    link.say(pl, "ghost.none_here");
                    return;
                }
                link.say(pl, "ghost.pick");
                for (String[] b : builds) pl.sendSystemMessage(pick(b[0], b[1]));
            }
        }));
        return 1;
    }

    private static MutableComponent pick(String key, String title) {
        return Component.literal("  " + title).withStyle(s -> s.withColor(ChatFormatting.AQUA)
                .withUnderlined(true)
                .withClickEvent(new ClickEvent(ClickEvent.Action.RUN_COMMAND, "/ql ghost " + key))
                .withHoverEvent(new HoverEvent(HoverEvent.Action.SHOW_TEXT, Component.literal("/ql ghost " + key))));
    }

    /** {@code /ql ghost <build>}: fetches the build and places its ghost where the player looks. */
    int place(ServerPlayer p, String key) {
        return place(p, key, false);
    }

    /** As {@code /ql ghost <build>}, or as asked from the website (5.16), which the player is told. */
    int place(ServerPlayer p, String key, boolean fromSite) {
        if (!api.configured()) {
            link.say(p, "not_configured");
            return 0;
        }
        if (!Capture.KEY.matcher(key).matches() || key.length() > 60) {
            link.say(p, "capture.bad_key");
            return 0;
        }
        UUID id = p.getUUID();
        link.say(p, fromSite ? "ghost.from_site" : "ghost.fetching", key);
        String path = "/api/minecraft/builds?build=" + URLEncoder.encode(key, StandardCharsets.UTF_8);
        api.get(path).thenAccept(r -> link.onPlayerThread(id, pl -> {
            if (r.unreachable()) link.say(pl, "unreachable");
            else if (r.status() == 404) link.say(pl, "ghost.no_build", key);
            else if (!r.ok() || r.body() == null) link.say(pl, "ghost.unreadable", key);
            else {
                Ghost g = Ghost.parse(r.body());
                if (g == null) {
                    link.say(pl, "ghost.unreadable", key);
                    return;
                }
                Live old = live.remove(id);
                if (old != null) view.clear(pl);
                builders.remove(id);
                g.moveTo(spot(pl, g));
                live.put(id, new Live(pl.level().dimension(), g));
                link.say(pl, "ghost.placed", g.title, g.sx, g.sy, g.sz, g.parts.size());
                changed(pl);
            }
        }));
        return 1;
    }

    /** Where a ghost goes: its north-west corner on the block the player looks at, one up. */
    static int[] spot(ServerPlayer p, Ghost g) {
        BlockPos at = LinkServer.target(p).above();
        return new int[]{at.getX(), at.getY(), at.getZ()};
    }

    /** After a change: saved, and drawn again. */
    private void changed(ServerPlayer p) {
        save(p.getUUID());
        redraw(p);
    }

    private void save(UUID id) {
        Live l = live.get(id);
        if (store == null || l == null) return;
        Ghost g = l.ghost();
        Builder b = builders.get(id);
        store.put(id, new GhostStore.Saved(g.key, l.level().location().toString(), g.origin.clone(), g.turns,
                g.hidden, b == null ? null : new int[]{b.pos.getX(), b.pos.getY(), b.pos.getZ()}));
    }

    /** Reads the saved ghosts, on server start. */
    void load(java.nio.file.Path file) {
        store = new GhostStore(file).load();
    }

    /** After a restart: the player's saved ghost, fetched again from Questline. */
    private void restore(ServerPlayer p) {
        UUID id = p.getUUID();
        GhostStore.Saved s = store == null ? null : store.get(id);
        if (s == null || live.containsKey(id) || !api.configured()) return;
        String path = "/api/minecraft/builds?build=" + URLEncoder.encode(s.key(), StandardCharsets.UTF_8);
        api.get(path).thenAccept(r -> link.onPlayerThread(id, pl -> {
            if (live.containsKey(id)) return;
            if (r.status() == 404) {
                store.put(id, null);
                return;
            }
            Ghost g = r.ok() && r.body() != null ? Ghost.parse(r.body()) : null;
            if (g == null) return;
            ResourceKey<Level> level;
            try {
                level = ResourceKey.create(net.minecraft.core.registries.Registries.DIMENSION,
                        net.minecraft.resources.ResourceLocation.parse(s.level()));
            } catch (RuntimeException bad) {
                return;
            }
            g.moveTo(s.origin());
            g.turns = s.turns();
            g.hidden = s.hidden();
            live.put(id, new Live(level, g));
            if (s.storage() != null)
                builders.put(id, new Builder(level, new BlockPos(s.storage()[0], s.storage()[1], s.storage()[2])));
            redraw(pl);
        }));
    }

    private Live mine(ServerPlayer p) {
        Live l = live.get(p.getUUID());
        if (l == null) link.say(p, "ghost.no_ghost");
        return l;
    }

    /** {@code /ql ghost here}: moves the ghost to where the player looks. */
    int here(ServerPlayer p) {
        Live l = mine(p);
        if (l == null) return 0;
        l.ghost().moveTo(spot(p, l.ghost()));
        live.put(p.getUUID(), new Live(p.level().dimension(), l.ghost()));
        changed(p);
        return 1;
    }

    /** The remote's right-click on a block: the ghost's corner goes there. */
    int moveTo(ServerPlayer p, int[] at) {
        Live l = mine(p);
        if (l == null) return 0;
        l.ghost().moveTo(at);
        live.put(p.getUUID(), new Live(p.level().dimension(), l.ghost()));
        changed(p);
        return 1;
    }

    /** {@code /ql ghost turn [left]}: a quarter turn clockwise, or back. */
    int turn(ServerPlayer p, int by) {
        Live l = mine(p);
        if (l == null) return 0;
        l.ghost().turnBy(by);
        changed(p);
        return 1;
    }

    /** {@code /ql ghost move <dx> <dy> <dz>}. */
    int move(ServerPlayer p, int dx, int dy, int dz) {
        Live l = mine(p);
        if (l == null) return 0;
        l.ghost().moveBy(dx, dy, dz);
        changed(p);
        return 1;
    }

    /** {@code /ql ghost hide|show}. */
    int hide(ServerPlayer p, boolean hidden) {
        Live l = mine(p);
        if (l == null) return 0;
        l.ghost().hidden = hidden;
        save(p.getUUID());
        if (hidden) view.clear(p);
        else redraw(p);
        link.say(p, hidden ? "ghost.hidden" : "ghost.shown");
        return 1;
    }

    /** {@code /ql ghost remove}. */
    int remove(ServerPlayer p) {
        Live l = live.remove(p.getUUID());
        builders.remove(p.getUUID());
        if (store != null) store.put(p.getUUID(), null);
        if (l == null) {
            link.say(p, "ghost.no_ghost");
            return 0;
        }
        view.clear(p);
        link.say(p, "ghost.removed", l.ghost().title);
        return 1;
    }

    // --- Drawing and checking -------------------------------------------------------------------------

    /** Draws the player's ghost again, with its progress, unless it is hidden or in another dimension. */
    void redraw(ServerPlayer p) {
        Live l = live.get(p.getUUID());
        if (l == null) return;
        if (l.ghost().hidden || !l.level().equals(p.level().dimension())) {
            view.clear(p);
            return;
        }
        view.show(p, l.ghost(), l.ghost().progress(reader(p.serverLevel())));
    }

    /**
     * Every second: each online player's ghost against the world; a finished one is gone. The client
     * half counts what is built for itself, so nothing is sent until then.
     */
    void tick(MinecraftServer s) {
        ++ticks;
        if (live.isEmpty()) return;
        if (ticks % (20 / Builder.PER_SECOND) == 0) build(s);
        if (ticks % CHECK_TICKS != 0) return;
        for (Map.Entry<UUID, Live> e : live.entrySet()) {
            ServerPlayer p = s.getPlayerList().getPlayer(e.getKey());
            Live l = e.getValue();
            if (p == null || !l.level().equals(p.level().dimension())) continue;
            Ghost.Progress progress = l.ghost().progress(reader(p.serverLevel()));
            if (progress.done()) {
                live.remove(e.getKey());
                builders.remove(e.getKey());
                if (store != null) store.put(e.getKey(), null);
                view.clear(p);
                link.say(p, "ghost.built", l.ghost().title);
            } else {
                ready(p, l);
            }
        }
    }

    // --- The builder storage --------------------------------------------------------------------------

    /** {@code /ql ghost link}: the container the player looks at becomes their ghost's builder storage. */
    int linkStorage(ServerPlayer p) {
        Live l = mine(p);
        if (l == null) return 0;
        BlockPos at = LinkServer.target(p).immutable();
        return linkStorage(p, l, at);
    }

    int linkStorage(ServerPlayer p, Live l, BlockPos at) {
        if (!l.level().equals(p.level().dimension())) {
            link.say(p, "capture.other_dimension");
            return 0;
        }
        if (Builder.storage(p.serverLevel(), at) == null) {
            link.say(p, "builder.not_storage");
            return 0;
        }
        if (!Builder.near(l.ghost(), at)) {
            link.say(p, "builder.too_far", Builder.REACH);
            return 0;
        }
        if (!p.mayInteract(p.serverLevel(), at)) {
            link.say(p, "builder.not_yours");
            return 0;
        }
        builders.put(p.getUUID(), new Builder(p.level().dimension(), at));
        save(p.getUUID());
        link.say(p, "builder.linked", l.ghost().title);
        ready(p, l);
        return 1;
    }

    /** {@code /ql ghost unlink}. */
    int unlinkStorage(ServerPlayer p) {
        if (builders.remove(p.getUUID()) == null) {
            link.say(p, "builder.none");
            return 0;
        }
        save(p.getUUID());
        link.say(p, "builder.unlinked");
        return 1;
    }

    /** Once a second for an idle builder: starts once the storage holds everything, else says what it lacks. */
    private void ready(ServerPlayer p, Live l) {
        Builder b = builders.get(p.getUUID());
        if (b == null || b.building || !b.level.equals(p.level().dimension())) return;
        ServerLevel level = p.serverLevel();
        net.neoforged.neoforge.items.IItemHandler h = Builder.storage(level, b.pos);
        if (h == null) {
            if (level.isLoaded(b.pos)) {
                builders.remove(p.getUUID());
                link.say(p, "builder.gone");
            }
            return;
        }
        List<Ghost.Placed> todo = b.todo(l.ghost(), p, level);
        if (todo.isEmpty()) return;
        Map<String, Integer> missing = b.missing(todo, h);
        if (missing.isEmpty()) {
            b.building = true;
            b.told = "";
            link.say(p, "builder.start", todo.size(), l.ghost().title);
            return;
        }
        String now = missing.toString();
        if (!now.equals(b.told)) {
            b.told = now;
            link.say(p, "builder.missing", Builder.list(missing));
        }
    }

    /** Every few ticks: each building storage places its next block. */
    private void build(MinecraftServer s) {
        for (Map.Entry<UUID, Builder> e : builders.entrySet()) {
            Builder b = e.getValue();
            if (!b.building) continue;
            ServerPlayer p = s.getPlayerList().getPlayer(e.getKey());
            Live l = live.get(e.getKey());
            if (p == null || l == null || !b.level.equals(p.level().dimension())) continue;
            ServerLevel level = p.serverLevel();
            net.neoforged.neoforge.items.IItemHandler h = Builder.storage(level, b.pos);
            if (h == null) continue;
            if (!Builder.near(l.ghost(), b.pos)) {
                b.building = false;
                link.say(p, "builder.too_far", Builder.REACH);
                continue;
            }
            switch (b.placeNext(l.ghost(), p, level, h)) {
                case PLACED -> {}
                case LACKING -> {
                    b.building = false;
                    link.say(p, "builder.paused");
                }
                case DONE -> {
                    b.building = false;
                    link.say(p, "builder.finished", b.placed);
                }
            }
        }
    }

    void login(ServerPlayer p) {
        if (live.containsKey(p.getUUID())) redraw(p);
        else restore(p);
    }

    void changedDimension(ServerPlayer p) {
        redraw(p);
    }

    void logout(ServerPlayer p) {
        hinted.remove(p.getUUID());
    }

    void stop() {
        live.clear();
        builders.clear();
        hinted.clear();
    }

    /** The world as the ghost reads it: air is null; chunks not loaded read as air. */
    static Capture.Reader reader(ServerLevel level) {
        BlockPos.MutableBlockPos at = new BlockPos.MutableBlockPos();
        return (x, y, z) -> {
            at.set(x, y, z);
            if (!level.isLoaded(at)) return null;
            BlockState s = level.getBlockState(at);
            if (s.isAir()) return null;
            return new Capture.State(BuiltInRegistries.BLOCK.getKey(s.getBlock()).toString(), props(s));
        };
    }

    static Map<String, String> props(BlockState s) {
        Map<String, String> out = new TreeMap<>();
        for (Map.Entry<Property<?>, Comparable<?>> e : s.getValues().entrySet())
            out.put(e.getKey().getName(), name(e.getKey(), e.getValue()));
        return out;
    }

    @SuppressWarnings({"unchecked", "rawtypes"})
    private static String name(Property p, Comparable v) {
        return p.getName(v);
    }
}
