package questline.link;

import com.google.gson.JsonArray;
import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Where each player's ghost stands (5.15), kept in {@code <world>/questline_link/ghosts.json} so it
 * holds across restarts: the build's key, the dimension, the corner, the turn, hidden or not, and the
 * linked storage. The structure itself is fetched again from Questline. Pure Java.
 */
public final class GhostStore {
    /** A saved ghost; {@code storage} is null when no storage is linked. */
    record Saved(String key, String level, int[] origin, int turns, boolean hidden, int[] storage) {}

    private final Path file;
    private final Map<UUID, Saved> saved = new ConcurrentHashMap<>();

    public GhostStore(Path file) {
        this.file = file;
    }

    /** Reads the file; a missing or broken one means no ghosts. */
    public GhostStore load() {
        saved.clear();
        if (file == null || !Files.isRegularFile(file)) return this;
        try {
            JsonElement root = JsonParser.parseString(Files.readString(file, StandardCharsets.UTF_8));
            if (!root.isJsonObject()) return this;
            for (Map.Entry<String, JsonElement> e : root.getAsJsonObject().entrySet()) {
                try {
                    JsonObject o = e.getValue().getAsJsonObject();
                    String key = o.get("key").getAsString();
                    if (!Capture.KEY.matcher(key).matches()) continue;
                    saved.put(UUID.fromString(e.getKey()), new Saved(key, o.get("level").getAsString(),
                            ints(o.getAsJsonArray("origin")), Math.floorMod(o.get("turns").getAsInt(), 4),
                            o.has("hidden") && o.get("hidden").getAsBoolean(),
                            o.has("storage") ? ints(o.getAsJsonArray("storage")) : null));
                } catch (RuntimeException skipped) {
                    // A broken entry is left out.
                }
            }
        } catch (IOException | RuntimeException broken) {
            saved.clear();
        }
        return this;
    }

    private static int[] ints(JsonArray a) {
        if (a.size() != 3) throw new IllegalArgumentException("not a position");
        return new int[]{a.get(0).getAsInt(), a.get(1).getAsInt(), a.get(2).getAsInt()};
    }

    private static JsonArray array(int[] v) {
        JsonArray a = new JsonArray();
        for (int i : v) a.add(i);
        return a;
    }

    public Saved get(UUID player) {
        return saved.get(player);
    }

    /** Saves a player's ghost (null removes it) and writes the file. False when it could not be written. */
    public boolean put(UUID player, Saved s) {
        if (s == null) {
            if (saved.remove(player) == null) return true;
        } else {
            saved.put(player, s);
        }
        return save();
    }

    private boolean save() {
        if (file == null) return false;
        JsonObject root = new JsonObject();
        for (Map.Entry<UUID, Saved> e : saved.entrySet()) {
            Saved s = e.getValue();
            JsonObject o = new JsonObject();
            o.addProperty("key", s.key());
            o.addProperty("level", s.level());
            o.add("origin", array(s.origin()));
            o.addProperty("turns", s.turns());
            if (s.hidden()) o.addProperty("hidden", true);
            if (s.storage() != null) o.add("storage", array(s.storage()));
            root.add(e.getKey().toString(), o);
        }
        try {
            Files.createDirectories(file.getParent());
            Path tmp = file.resolveSibling(file.getFileName() + ".tmp");
            Files.writeString(tmp, root.toString(), StandardCharsets.UTF_8);
            Files.move(tmp, file, StandardCopyOption.REPLACE_EXISTING);
            return true;
        } catch (IOException e) {
            return false;
        }
    }
}
