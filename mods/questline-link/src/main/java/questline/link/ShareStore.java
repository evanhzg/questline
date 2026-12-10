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
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

/**
 * The kinds each player turned off with {@code /ql share <kind> off} (5.9), kept in
 * {@code <world>/questline_link/share.json} so they hold across restarts. Pure Java.
 */
public final class ShareStore {
    private final Path file;
    private final Map<UUID, Set<String>> off = new ConcurrentHashMap<>();

    public ShareStore(Path file) {
        this.file = file;
    }

    /** Reads the file; a missing or broken one means every player shares what the server shares. */
    public ShareStore load() {
        off.clear();
        if (file == null || !Files.isRegularFile(file)) return this;
        try {
            JsonElement root = JsonParser.parseString(Files.readString(file, StandardCharsets.UTF_8));
            if (!root.isJsonObject()) return this;
            for (Map.Entry<String, JsonElement> e : root.getAsJsonObject().entrySet()) {
                if (!e.getValue().isJsonArray()) continue;
                Set<String> kinds = ConcurrentHashMap.newKeySet();
                for (JsonElement k : e.getValue().getAsJsonArray())
                    if (k.isJsonPrimitive() && Situation.KINDS.contains(k.getAsString())) kinds.add(k.getAsString());
                try {
                    if (!kinds.isEmpty()) off.put(UUID.fromString(e.getKey()), kinds);
                } catch (IllegalArgumentException notUuid) {
                    // skipped
                }
            }
        } catch (IOException | RuntimeException broken) {
            off.clear();
        }
        return this;
    }

    public boolean isOff(UUID player, String kind) {
        Set<String> s = off.get(player);
        return s != null && s.contains(kind);
    }

    /** Turns a kind on or off for a player and saves the file. False when it could not be saved. */
    public boolean set(UUID player, String kind, boolean on) {
        if (on) {
            Set<String> s = off.get(player);
            if (s != null) {
                s.remove(kind);
                if (s.isEmpty()) off.remove(player);
            }
        } else {
            off.computeIfAbsent(player, k -> ConcurrentHashMap.newKeySet()).add(kind);
        }
        return save();
    }

    private boolean save() {
        if (file == null) return false;
        JsonObject root = new JsonObject();
        for (Map.Entry<UUID, Set<String>> e : off.entrySet()) {
            JsonArray a = new JsonArray();
            for (String k : new TreeSet<>(e.getValue())) a.add(k);
            root.add(e.getKey().toString(), a);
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
