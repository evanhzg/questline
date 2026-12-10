package questline.link;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;

import java.util.Collection;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.UUID;
import java.util.regex.Pattern;

/**
 * A linked player's situation (5.9), as {@code POST /api/minecraft/situation} takes it
 * (apps/web/lib/situation.ts): each kind the server and the player share. Pure Java: the readers fill a
 * {@link Snapshot}, this turns it into the body and tells which kinds changed since the last send.
 */
public final class Situation {
    public static final String INVENTORY = "inventory";
    public static final String DIMENSION = "dimension";
    public static final String POKEDEX = "pokedex";
    public static final String RECIPES = "recipes";
    public static final List<String> KINDS = List.of(INVENTORY, DIMENSION, POKEDEX, RECIPES);

    /** The limits Questline takes; past them the rest is left out rather than the report refused. */
    static final int MAX_ITEMS = 5_000;
    static final int MAX_SPECIES = 5_000;
    static final int MAX_RECIPES = 200_000;
    static final int MAX_COUNT = 10_000_000;

    private static final Pattern ID = Pattern.compile("^[a-z0-9_.-]+:[a-z0-9_./-]+$");

    /** Where the player is: the dimension and the chunk (16 blocks), never the exact position. */
    public record Place(String dimension, int chunkX, int chunkZ) {}

    /** What was read for one player. A kind not read (turned off, or not installed) is null. */
    public record Snapshot(Map<String, Integer> inventory, Place place, Map<String, String> pokedex,
                           Collection<String> recipes) {}

    private Situation() {}

    static boolean validId(String s) {
        return s != null && s.length() <= 200 && ID.matcher(s).matches();
    }

    /** Each kind present in the snapshot as the JSON Questline takes, sorted so equal reads compare equal. */
    public static Map<String, JsonElement> kinds(Snapshot s) {
        Map<String, JsonElement> out = new LinkedHashMap<>();
        if (s.inventory() != null) {
            JsonArray a = new JsonArray();
            int n = 0;
            for (Map.Entry<String, Integer> e : new TreeMap<>(s.inventory()).entrySet()) {
                if (!validId(e.getKey()) || e.getValue() == null || e.getValue() < 1) continue;
                if (n++ >= MAX_ITEMS) break;
                JsonObject o = new JsonObject();
                o.addProperty("item", e.getKey());
                o.addProperty("count", Math.min(MAX_COUNT, e.getValue()));
                a.add(o);
            }
            out.put(INVENTORY, a);
        }
        if (s.place() != null && validId(s.place().dimension())) {
            JsonObject o = new JsonObject();
            o.addProperty("id", s.place().dimension());
            o.addProperty("chunkX", s.place().chunkX());
            o.addProperty("chunkZ", s.place().chunkZ());
            out.put(DIMENSION, o);
        }
        if (s.pokedex() != null) {
            JsonArray a = new JsonArray();
            int n = 0;
            for (Map.Entry<String, String> e : new TreeMap<>(s.pokedex()).entrySet()) {
                String state = e.getValue();
                if (!validId(e.getKey()) || !("seen".equals(state) || "caught".equals(state))) continue;
                if (n++ >= MAX_SPECIES) break;
                JsonObject o = new JsonObject();
                o.addProperty("species", e.getKey());
                o.addProperty("state", state);
                a.add(o);
            }
            out.put(POKEDEX, a);
        }
        if (s.recipes() != null) {
            JsonArray a = new JsonArray();
            int n = 0;
            for (String r : new TreeSet<>(s.recipes())) {
                if (!validId(r)) continue;
                if (n++ >= MAX_RECIPES) break;
                a.add(r);
            }
            out.put(RECIPES, a);
        }
        return out;
    }

    /** A short digest of a kind's JSON, to send it only when it changed. */
    public static String digest(JsonElement e) {
        String s = e.toString();
        return Integer.toHexString(s.hashCode()) + ":" + s.length();
    }

    /** The digest kept for a kind that was sent as turned off. */
    public static final String OFF = "off";

    /**
     * The kinds to send now: each shared kind whose digest differs from the last one sent, and each
     * kind not shared that was not yet sent as off. Everything when {@code force}.
     */
    public static Delta delta(Map<String, JsonElement> shared, Map<String, String> lastSent, boolean force) {
        Map<String, JsonElement> send = new LinkedHashMap<>();
        Map<String, String> digests = new LinkedHashMap<>();
        List<String> off = new java.util.ArrayList<>();
        for (String k : KINDS) {
            JsonElement e = shared.get(k);
            String d = e == null ? OFF : digest(e);
            if (!force && d.equals(lastSent.get(k))) continue;
            digests.put(k, d);
            if (e == null) off.add(k);
            else send.put(k, e);
        }
        return new Delta(send, off, digests);
    }

    /** What to send, and the digests to keep once Questline took it. */
    public record Delta(Map<String, JsonElement> send, List<String> off, Map<String, String> digests) {
        public boolean isEmpty() {
            return send.isEmpty() && off.isEmpty();
        }
    }

    public static JsonObject body(UUID player, String name, Delta d) {
        JsonObject o = new JsonObject();
        o.addProperty("player", player.toString());
        o.addProperty("name", name);
        for (Map.Entry<String, JsonElement> e : d.send().entrySet()) o.add(e.getKey(), e.getValue());
        if (!d.off().isEmpty()) {
            JsonArray off = new JsonArray();
            for (String k : d.off()) off.add(k);
            o.add("off", off);
        }
        return o;
    }
}
