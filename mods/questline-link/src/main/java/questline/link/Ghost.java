package questline.link;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

/**
 * A ghost (5.15): a library build placed in the world as a guide, for one player. It holds the build's
 * structure as Questline sends it (docs/structure-format.md), where it stands and how it is turned. Pure:
 * the server reads the world through {@link Capture.Reader} and draws or builds it.
 *
 * <p>Turning is in quarter turns clockwise seen from above, around the structure's north-west corner,
 * which stays at {@link #origin}: block positions turn, and so do the properties that say a direction
 * ({@code facing}, {@code axis}, {@code rotation}, and a fence's {@code north}/{@code east}/...).
 */
final class Ghost {
    /** One block of the structure: its position in the build and its state. */
    record Part(int x, int y, int z, Capture.State state, String item) {}

    /** A block placed in the world: where, and the state it should have once turned. */
    record Placed(int x, int y, int z, Capture.State state, String item) {}

    /** An item and how many the build takes. */
    record Need(String item, int count) {}

    final String key;
    final String title;
    final int sx;
    final int sy;
    final int sz;
    final List<Part> parts;
    final List<Need> needs;
    /** The world position of the build's lowest north-west corner, once turned. */
    int[] origin = {0, 0, 0};
    /** Quarter turns clockwise, 0 to 3. */
    int turns;
    boolean hidden;

    Ghost(String key, String title, int sx, int sy, int sz, List<Part> parts, List<Need> needs) {
        this.key = key;
        this.title = title;
        this.sx = sx;
        this.sy = sy;
        this.sz = sz;
        this.parts = parts;
        this.needs = needs;
    }

    /** The ghost from Questline's reply to {@code GET /api/minecraft/builds?build=<key>}, or null. */
    static Ghost parse(JsonObject o) {
        try {
            JsonObject s = o.getAsJsonObject("structure");
            JsonArray size = s.getAsJsonArray("size");
            List<Capture.State> palette = new ArrayList<>();
            List<String> items = new ArrayList<>();
            for (JsonElement e : s.getAsJsonArray("palette")) {
                JsonObject p = e.getAsJsonObject();
                Map<String, String> props = new TreeMap<>();
                if (p.has("props"))
                    for (Map.Entry<String, JsonElement> kv : p.getAsJsonObject("props").entrySet())
                        props.put(kv.getKey(), kv.getValue().getAsString());
                palette.add(new Capture.State(p.get("block").getAsString(), props));
                items.add(p.has("item") ? p.get("item").getAsString() : null);
            }
            List<Part> parts = new ArrayList<>();
            for (JsonElement e : s.getAsJsonArray("blocks")) {
                JsonArray b = e.getAsJsonArray();
                int i = b.get(3).getAsInt();
                parts.add(new Part(b.get(0).getAsInt(), b.get(1).getAsInt(), b.get(2).getAsInt(),
                        palette.get(i), items.get(i)));
            }
            List<Need> needs = new ArrayList<>();
            if (o.has("materials"))
                for (JsonElement e : o.getAsJsonArray("materials")) {
                    JsonObject m = e.getAsJsonObject();
                    needs.add(new Need(m.get("item").getAsString(), m.get("count").getAsInt()));
                }
            return new Ghost(o.get("key").getAsString(), o.get("title").getAsString(),
                    size.get(0).getAsInt(), size.get(1).getAsInt(), size.get(2).getAsInt(), parts, needs);
        } catch (RuntimeException e) {
            return null;
        }
    }

    // --- Turning --------------------------------------------------------------------------------------

    private static final String[] SIDES = {"north", "east", "south", "west"};

    /** A side turned clockwise {@code turns} times, or the value itself when it is not a side. */
    static String turnSide(String side, int turns) {
        for (int i = 0; i < 4; i++)
            if (SIDES[i].equals(side)) return SIDES[(i + turns) % 4];
        return side;
    }

    /** A block state's direction properties after {@code turns} quarter turns clockwise. */
    static Capture.State turn(Capture.State s, int turns) {
        int t = Math.floorMod(turns, 4);
        if (t == 0 || s.props().isEmpty()) return s;
        Map<String, String> out = new TreeMap<>();
        for (Map.Entry<String, String> kv : s.props().entrySet()) {
            String k = kv.getKey();
            String v = kv.getValue();
            switch (k) {
                case "facing", "horizontal_facing" -> out.put(k, turnSide(v, t));
                case "axis" -> out.put(k, t % 2 == 1 && !"y".equals(v) ? ("x".equals(v) ? "z" : "x") : v);
                case "rotation" -> {
                    try {
                        out.put(k, String.valueOf(Math.floorMod(Integer.parseInt(v) + 4 * t, 16)));
                    } catch (NumberFormatException e) {
                        out.put(k, v);
                    }
                }
                // A fence's or a pane's sides, a redstone wire's: the key turns, not the value.
                case "north", "east", "south", "west" -> out.put(turnSide(k, t), v);
                default -> out.put(k, v);
            }
        }
        return new Capture.State(s.block(), out);
    }

    /** The width along x and z once turned. */
    int turnedX() {
        return turns % 2 == 0 ? sx : sz;
    }

    int turnedZ() {
        return turns % 2 == 0 ? sz : sx;
    }

    /** A part's position in the build once turned, from the turned build's north-west corner. */
    int[] local(Part p) {
        return switch (turns) {
            case 1 -> new int[]{sz - 1 - p.z(), p.y(), p.x()};
            case 2 -> new int[]{sx - 1 - p.x(), p.y(), sz - 1 - p.z()};
            case 3 -> new int[]{p.z(), p.y(), sx - 1 - p.x()};
            default -> new int[]{p.x(), p.y(), p.z()};
        };
    }

    /** Every block in the world, bottom layer first, with its turned state. */
    List<Placed> placed() {
        List<Placed> out = new ArrayList<>(parts.size());
        for (Part p : parts) {
            int[] l = local(p);
            out.add(new Placed(origin[0] + l[0], origin[1] + l[1], origin[2] + l[2], turn(p.state(), turns),
                    p.item()));
        }
        out.sort((a, b) -> a.y() != b.y() ? Integer.compare(a.y(), b.y())
                : a.z() != b.z() ? Integer.compare(a.z(), b.z()) : Integer.compare(a.x(), b.x()));
        return out;
    }

    /** What the client half draws: the turned states, and each block from the origin with its state's index. */
    record Draw(String title, int ox, int oy, int oz, List<String> states, int[] blocks) {}

    Draw draw() {
        Map<String, Integer> index = new java.util.HashMap<>();
        List<String> states = new ArrayList<>();
        List<Placed> placed = placed();
        int[] blocks = new int[placed.size() * 4];
        int i = 0;
        for (Placed p : placed) {
            String s = text(p.state());
            Integer at = index.get(s);
            if (at == null) {
                at = states.size();
                index.put(s, at);
                states.add(s);
            }
            blocks[i++] = p.x() - origin[0];
            blocks[i++] = p.y() - origin[1];
            blocks[i++] = p.z() - origin[2];
            blocks[i++] = at;
        }
        return new Draw(title, origin[0], origin[1], origin[2], states, blocks);
    }

    /** A block state as the game's commands write it: {@code minecraft:furnace[facing=west,lit=false]}. */
    static String text(Capture.State s) {
        if (s.props().isEmpty()) return s.block();
        StringBuilder b = new StringBuilder(s.block()).append('[');
        boolean first = true;
        for (Map.Entry<String, String> kv : new TreeMap<>(s.props()).entrySet()) {
            if (!first) b.append(',');
            b.append(kv.getKey()).append('=').append(kv.getValue());
            first = false;
        }
        return b.append(']').toString();
    }

    /** Turns the ghost a quarter clockwise ({@code by} 1) or back ({@code by} -1), in place. */
    void turnBy(int by) {
        turns = Math.floorMod(turns + by, 4);
    }

    void moveBy(int dx, int dy, int dz) {
        origin = new int[]{origin[0] + dx, origin[1] + dy, origin[2] + dz};
    }

    /** Places the ghost so its north-west corner is at {@code at}. */
    void moveTo(int[] at) {
        origin = at.clone();
    }

    // --- Against the world ----------------------------------------------------------------------------

    /**
     * Properties a block must have as drawn to count as built: the ones the player chooses by how they
     * place it. Not the ones the game works out from the neighbours (a stair's or a rail's shape, a
     * door's hinge, a chest's half, a fence's sides), nor a sign's sixteen rotations.
     */
    private static final java.util.Set<String> SHAPE = java.util.Set.of(
            "facing", "horizontal_facing", "axis", "half", "part", "face");

    /** True when what is in the world is the block the ghost wants there (same id, same way round). */
    static boolean matches(Capture.State want, Capture.State have) {
        if (have == null || !want.block().equals(have.block())) return false;
        for (Map.Entry<String, String> kv : want.props().entrySet()) {
            String k = kv.getKey();
            // A slab's type (bottom, top, double) is chosen; a chest's (single, left, right) is not.
            boolean counts = SHAPE.contains(k) || ("type".equals(k) && want.block().endsWith("_slab"));
            if (counts && have.props().containsKey(k) && !kv.getValue().equals(have.props().get(k))) return false;
        }
        return true;
    }

    /** How far the build is: blocks in place, of all. */
    record Progress(int built, int total) {
        boolean done() {
            return total > 0 && built == total;
        }
    }

    Progress progress(Capture.Reader world) {
        int built = 0;
        for (Placed p : placed())
            if (matches(p.state(), world.at(p.x(), p.y(), p.z()))) built++;
        return new Progress(built, parts.size());
    }

    // --- The builder storage --------------------------------------------------------------------------

    /**
     * What the storage still lacks to build what is not in place yet, by item (empty: it can start).
     * {@code itemOf} gives the item that places a state, or null for one nothing places (a piston head).
     */
    static Map<String, Integer> missing(List<Placed> todo, Map<String, Integer> held,
                                        java.util.function.Function<Placed, String> itemOf) {
        Map<String, Integer> want = new LinkedHashMap<>();
        for (Placed p : todo) {
            String item = itemOf.apply(p);
            int n = cost(p.state());
            if (item != null && n > 0) want.merge(item, n, Integer::sum);
        }
        Map<String, Integer> out = new LinkedHashMap<>();
        want.forEach((item, n) -> {
            int lack = n - held.getOrDefault(item, 0);
            if (lack > 0) out.put(item, lack);
        });
        return out;
    }

    /**
     * How many items a block takes, as the website counts materials: none for the second half of a door,
     * a bed or a tall plant (it comes with the first), two for a double slab, else one.
     */
    static int cost(Capture.State s) {
        Map<String, String> p = s.props();
        if ("upper".equals(p.get("half")) || "head".equals(p.get("part")) || "top".equals(p.get("part"))) return 0;
        if ("double".equals(p.get("type")) && s.block().endsWith("_slab")) return 2;
        return 1;
    }

    /** The blocks still to place, bottom first: not in place, and with air (or something to replace) there. */
    List<Placed> todo(Capture.Reader world, java.util.function.Predicate<Capture.State> replaceable) {
        List<Placed> out = new ArrayList<>();
        for (Placed p : placed()) {
            Capture.State have = world.at(p.x(), p.y(), p.z());
            if (matches(p.state(), have)) continue;
            if (have == null || replaceable.test(have)) out.add(p);
        }
        return out;
    }
}
