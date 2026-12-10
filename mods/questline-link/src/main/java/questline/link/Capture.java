package questline.link;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;

import java.util.HashMap;
import java.util.Map;
import java.util.TreeMap;
import java.util.regex.Pattern;

/**
 * {@code /ql capture} (5.11): the blocks between two corners, in Questline's structure format
 * (docs/structure-format.md), for a build in the website's library. Pure: the server reads the blocks
 * through {@link Reader}, with the game's own API, and sends the body.
 */
final class Capture {
    /** The most blocks a side, and in all, Questline takes (STRUCTURE_LIMITS in @questline/minecraft). */
    static final int SIDE = 64;
    static final int MAX_BLOCKS = 32_768;
    /** A library build's key: lower-case words joined by dashes. */
    static final Pattern KEY = Pattern.compile("^[a-z0-9]+(?:-[a-z0-9]+)*$");

    /** A block state: its id and its properties. */
    record State(String block, Map<String, String> props) {}

    /** The block at a position, or null for air. */
    interface Reader {
        State at(int x, int y, int z);
    }

    /** The box between two corners, both included. */
    record Box(int x1, int y1, int z1, int x2, int y2, int z2) {
        static Box of(int[] a, int[] b) {
            return new Box(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.min(a[2], b[2]),
                    Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.max(a[2], b[2]));
        }

        int sx() {
            return x2 - x1 + 1;
        }

        int sy() {
            return y2 - y1 + 1;
        }

        int sz() {
            return z2 - z1 + 1;
        }

        boolean tooBig() {
            return sx() > SIDE || sy() > SIDE || sz() > SIDE;
        }
    }

    /** The body to send, or the message key (and its arguments) saying why not. */
    record Result(JsonObject body, int blocks, String error, Object[] args) {
        static Result fail(String error, Object... args) {
            return new Result(null, 0, error, args);
        }
    }

    private Capture() {}

    /** Reads the box, bottom layer first, and makes the body. */
    static Result read(String build, String player, Box box, Reader reader) {
        if (!KEY.matcher(build).matches() || build.length() > 60) return Result.fail("capture.bad_key");
        if (box.tooBig()) return Result.fail("capture.too_big", box.sx(), box.sy(), box.sz(), SIDE);
        Map<String, Integer> index = new HashMap<>();
        JsonArray palette = new JsonArray();
        JsonArray blocks = new JsonArray();
        int n = 0;
        for (int y = box.y1(); y <= box.y2(); y++) {
            for (int z = box.z1(); z <= box.z2(); z++) {
                for (int x = box.x1(); x <= box.x2(); x++) {
                    State s = reader.at(x, y, z);
                    if (s == null) continue;
                    if (++n > MAX_BLOCKS) return Result.fail("capture.too_many", MAX_BLOCKS);
                    Map<String, String> props = new TreeMap<>(s.props());
                    String key = s.block() + props;
                    Integer i = index.get(key);
                    if (i == null) {
                        i = palette.size();
                        index.put(key, i);
                        JsonObject p = new JsonObject();
                        p.addProperty("block", s.block());
                        if (!props.isEmpty()) {
                            JsonObject o = new JsonObject();
                            props.forEach(o::addProperty);
                            p.add("props", o);
                        }
                        palette.add(p);
                    }
                    JsonArray b = new JsonArray();
                    b.add(x - box.x1());
                    b.add(y - box.y1());
                    b.add(z - box.z1());
                    b.add(i);
                    blocks.add(b);
                }
            }
        }
        if (n == 0) return Result.fail("capture.empty");
        JsonObject body = new JsonObject();
        body.addProperty("build", build);
        if (player != null) body.addProperty("player", player);
        body.addProperty("format", 1);
        JsonArray size = new JsonArray();
        size.add(box.sx());
        size.add(box.sy());
        size.add(box.sz());
        body.add("size", size);
        body.add("palette", palette);
        body.add("blocks", blocks);
        return new Result(body, n, null, new Object[0]);
    }

    /** The error Questline gave, for the player. */
    static String error(JsonObject reply) {
        if (reply == null || !reply.has("error") || !reply.get("error").isJsonPrimitive()) return "?";
        String e = reply.get("error").getAsString();
        return e.length() > 200 ? e.substring(0, 200) : e;
    }

    /** For the tests: a reader over a map of "x,y,z" to states. */
    static Reader of(Map<String, State> at) {
        return (x, y, z) -> at.get(x + "," + y + "," + z);
    }

}
