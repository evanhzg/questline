package questline.link;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.zip.GZIPOutputStream;

/**
 * The server's recipe graph (5.9), as {@code POST /api/minecraft/recipes} takes it
 * (apps/web/lib/situation.ts, packages/adapters/minecraft/src/recipes.ts): every recipe as the server
 * loads it, after the pack's scripts, and every item tag. Sent in parts, each well under the 1 MB a
 * proxy may allow once gzip. Pure Java: {@code RecipeReader} fills the lists.
 */
public final class RecipeExport {
    /** One input: the items that fit it (at most 64, the first shown), its tag when it is one, how many. */
    public record Input(List<String> items, String tag, int count) {}

    public record Recipe(String id, String type, String output, int count, List<Input> inputs) {}

    public record Tag(String tag, List<String> items) {}

    static final int ITEMS_PER_INPUT = 64;
    static final int MAX_INPUTS = 81;
    static final int ITEMS_PER_TAG = 20_000;
    /** A part holds at most this many recipes and tags together, and about this much JSON. */
    static final int PART_ENTRIES = 2_000;
    static final int PART_CHARS = 3_000_000;

    private RecipeExport() {}

    /**
     * Joins equal inputs (a shaped recipe lists each slot), drops empty ones and caps the lists. The
     * order of first appearance is kept.
     */
    public static List<Input> merge(List<Input> inputs) {
        Map<String, Input> by = new LinkedHashMap<>();
        for (Input i : inputs) {
            List<String> items = i.items().stream().filter(Situation::validId).limit(ITEMS_PER_INPUT).toList();
            if (items.isEmpty() || i.count() < 1) continue;
            String tag = Situation.validId(i.tag()) ? i.tag() : null;
            String key = (tag == null ? "" : tag) + "|" + String.join(" ", items);
            Input have = by.get(key);
            by.put(key, new Input(items, tag, (have == null ? 0 : have.count()) + i.count()));
            if (by.size() >= MAX_INPUTS) break;
        }
        return new ArrayList<>(by.values());
    }

    static JsonObject json(Recipe r) {
        JsonObject o = new JsonObject();
        o.addProperty("id", r.id());
        o.addProperty("type", r.type());
        o.addProperty("output", r.output());
        o.addProperty("count", Math.max(1, Math.min(1_000_000, r.count())));
        JsonArray ins = new JsonArray();
        for (Input i : r.inputs()) {
            JsonObject x = new JsonObject();
            JsonArray items = new JsonArray();
            for (String s : i.items()) items.add(s);
            x.add("items", items);
            if (i.tag() != null) x.addProperty("tag", i.tag());
            x.addProperty("count", Math.min(1_000_000, i.count()));
            ins.add(x);
        }
        o.add("ingredients", ins);
        return o;
    }

    static JsonObject json(Tag t) {
        JsonObject o = new JsonObject();
        o.addProperty("tag", t.tag());
        JsonArray items = new JsonArray();
        t.items().stream().filter(Situation::validId).limit(ITEMS_PER_TAG).forEach(items::add);
        o.add("items", items);
        return o;
    }

    /** Recipes and tags as sent: valid ids only, sorted, so the same pack gives the same export. */
    public static List<Recipe> clean(List<Recipe> recipes) {
        return recipes.stream()
                .filter(r -> Situation.validId(r.id()) && Situation.validId(r.type()) && Situation.validId(r.output()))
                .map(r -> new Recipe(r.id(), r.type(), r.output(), r.count(), merge(r.inputs())))
                .sorted(Comparator.comparing(Recipe::id))
                .toList();
    }

    public static List<Tag> cleanTags(List<Tag> tags) {
        return tags.stream().filter(t -> Situation.validId(t.tag()))
                .map(t -> new Tag(t.tag(), t.items().stream().sorted().toList()))
                .sorted(Comparator.comparing(Tag::tag))
                .toList();
    }

    /** A SHA-256 of every recipe and tag: an export equal to the last one sent is not sent again. */
    public static String fingerprint(List<Recipe> recipes, List<Tag> tags) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            for (Recipe r : recipes) md.update((json(r) + "\n").getBytes(StandardCharsets.UTF_8));
            md.update("tags\n".getBytes(StandardCharsets.UTF_8));
            for (Tag t : tags) md.update((json(t) + "\n").getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(md.digest());
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    /** The parts' bodies, in order; every part names the export and how many parts it has. */
    public static List<JsonObject> parts(String exportId, String fingerprint, List<Recipe> recipes, List<Tag> tags) {
        List<JsonArray[]> chunks = new ArrayList<>();
        JsonArray rs = new JsonArray(), ts = new JsonArray();
        int entries = 0, chars = 0;
        List<JsonObject> all = new ArrayList<>(recipes.size() + tags.size());
        for (Recipe r : recipes) all.add(json(r));
        int firstTag = all.size();
        for (Tag t : tags) all.add(json(t));
        for (int i = 0; i < all.size(); i++) {
            JsonObject o = all.get(i);
            int size = o.toString().length();
            if (entries > 0 && (entries >= PART_ENTRIES || chars + size > PART_CHARS)) {
                chunks.add(new JsonArray[]{rs, ts});
                rs = new JsonArray();
                ts = new JsonArray();
                entries = 0;
                chars = 0;
            }
            (i < firstTag ? rs : ts).add(o);
            entries++;
            chars += size;
        }
        chunks.add(new JsonArray[]{rs, ts});
        List<JsonObject> out = new ArrayList<>();
        for (int i = 0; i < chunks.size(); i++) {
            JsonObject p = new JsonObject();
            p.addProperty("exportId", exportId);
            p.addProperty("fingerprint", fingerprint);
            p.addProperty("part", i);
            p.addProperty("parts", chunks.size());
            p.add("recipes", chunks.get(i)[0]);
            p.add("tags", chunks.get(i)[1]);
            out.add(p);
        }
        return out;
    }

    public static byte[] gzip(String text) {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        try (GZIPOutputStream z = new GZIPOutputStream(bytes)) {
            z.write(text.getBytes(StandardCharsets.UTF_8));
        } catch (IOException e) {
            throw new IllegalStateException(e);
        }
        return bytes.toByteArray();
    }
}
