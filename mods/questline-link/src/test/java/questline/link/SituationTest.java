package questline.link;

import com.google.gson.JsonElement;
import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.zip.GZIPInputStream;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** The situation and export bodies match what Questline takes (apps/web/lib/situation.ts). */
class SituationTest {
    private static final UUID A = UUID.fromString("0f1e2d3c-4b5a-4968-8776-a5b4c3d2e1f0");

    private static Situation.Snapshot snap(int diamonds) {
        return new Situation.Snapshot(
                Map.of("minecraft:diamond", diamonds, "minecraft:stick", 3, "Bad Id", 1),
                new Situation.Place("minecraft:the_nether", -4, 12),
                Map.of("cobblemon:pikachu", "caught", "cobblemon:eevee", "seen", "cobblemon:mew", "none"),
                List.of("minecraft:torch", "minecraft:chest", "minecraft:torch"));
    }

    @Test
    void buildsTheBodyQuestlineTakes() {
        Situation.Delta d = Situation.delta(Situation.kinds(snap(5)), Map.of(), false);
        assertEquals("{\"player\":\"" + A + "\",\"name\":\"Alex\","
                        + "\"inventory\":[{\"item\":\"minecraft:diamond\",\"count\":5},{\"item\":\"minecraft:stick\",\"count\":3}],"
                        + "\"dimension\":{\"id\":\"minecraft:the_nether\",\"chunkX\":-4,\"chunkZ\":12},"
                        + "\"pokedex\":[{\"species\":\"cobblemon:eevee\",\"state\":\"seen\"},{\"species\":\"cobblemon:pikachu\",\"state\":\"caught\"}],"
                        + "\"recipes\":[\"minecraft:chest\",\"minecraft:torch\"]}",
                Situation.body(A, "Alex", d).toString());
    }

    @Test
    void sendsOnlyWhatChangedAndTheKindsTurnedOffOnce() {
        Map<String, String> sent = new HashMap<>();
        Situation.Delta first = Situation.delta(Situation.kinds(snap(5)), sent, false);
        assertEquals(4, first.send().size());
        sent.putAll(first.digests());

        assertTrue(Situation.delta(Situation.kinds(snap(5)), sent, false).isEmpty());
        Situation.Delta more = Situation.delta(Situation.kinds(snap(6)), sent, false);
        assertEquals(List.of(Situation.INVENTORY), List.copyOf(more.send().keySet()));
        assertTrue(more.off().isEmpty());
        sent.putAll(more.digests());

        // The player turns the Pokédex off: sent once as off, then not again.
        Situation.Snapshot noDex = new Situation.Snapshot(Map.of("minecraft:diamond", 6, "minecraft:stick", 3),
                new Situation.Place("minecraft:the_nether", -4, 12), null,
                List.of("minecraft:torch", "minecraft:chest"));
        Situation.Delta off = Situation.delta(Situation.kinds(noDex), sent, false);
        assertEquals(List.of(Situation.POKEDEX), off.off());
        assertTrue(off.send().isEmpty());
        assertEquals("{\"player\":\"" + A + "\",\"name\":\"Alex\",\"off\":[\"pokedex\"]}",
                Situation.body(A, "Alex", off).toString());
        sent.putAll(off.digests());
        assertTrue(Situation.delta(Situation.kinds(noDex), sent, false).isEmpty());
        assertEquals(4, Situation.delta(Situation.kinds(noDex), sent, true).digests().size());
    }

    @Test
    void keepsEachPlayersChoiceInTheWorldFolder(@TempDir Path dir) throws IOException {
        Path f = dir.resolve("questline_link/share.json");
        ShareStore s = new ShareStore(f).load();
        assertFalse(s.isOff(A, Situation.INVENTORY));
        assertTrue(s.set(A, Situation.INVENTORY, false));
        assertTrue(s.set(A, Situation.RECIPES, false));
        assertTrue(s.set(A, Situation.RECIPES, true));
        ShareStore again = new ShareStore(f).load();
        assertTrue(again.isOff(A, Situation.INVENTORY));
        assertFalse(again.isOff(A, Situation.RECIPES));
        assertEquals("{\"" + A + "\":[\"inventory\"]}", Files.readString(f));
        Files.writeString(f, "not json");
        assertFalse(new ShareStore(f).load().isOff(A, Situation.INVENTORY));
    }

    private static RecipeExport.Input in(String item, String tag) {
        return new RecipeExport.Input(List.of(item), tag, 1);
    }

    @Test
    void joinsEqualInputsAndKeepsTheirTag() {
        List<RecipeExport.Input> merged = RecipeExport.merge(List.of(
                in("minecraft:iron_ingot", "c:ingots/iron"), in("minecraft:stick", null),
                in("minecraft:iron_ingot", "c:ingots/iron"), new RecipeExport.Input(List.of(), null, 1),
                in("minecraft:iron_ingot", "c:ingots/iron")));
        assertEquals(List.of(new RecipeExport.Input(List.of("minecraft:iron_ingot"), "c:ingots/iron", 3),
                new RecipeExport.Input(List.of("minecraft:stick"), null, 1)), merged);
    }

    @Test
    void splitsTheExportIntoPartsWithTheSameFingerprint() throws IOException {
        List<RecipeExport.Recipe> recipes = new ArrayList<>();
        for (int i = 0; i < 4500; i++)
            recipes.add(new RecipeExport.Recipe("pack:r" + i, "minecraft:crafting_shaped", "minecraft:torch", 4,
                    List.of(in("minecraft:coal", null), in("minecraft:stick", "c:rods/wooden"))));
        recipes.add(new RecipeExport.Recipe("Bad", "minecraft:crafting_shaped", "minecraft:torch", 1, List.of()));
        List<RecipeExport.Tag> tags = List.of(new RecipeExport.Tag("c:rods/wooden", List.of("minecraft:stick")));
        List<RecipeExport.Recipe> clean = RecipeExport.clean(recipes);
        assertEquals(4500, clean.size());
        String fp = RecipeExport.fingerprint(clean, RecipeExport.cleanTags(tags));
        assertEquals(64, fp.length());
        assertNotEquals(fp, RecipeExport.fingerprint(clean.subList(1, clean.size()), tags));

        List<JsonObject> parts = RecipeExport.parts("abcdef0123456789", fp, clean, RecipeExport.cleanTags(tags));
        assertEquals(3, parts.size());
        int r = 0, t = 0;
        for (int i = 0; i < parts.size(); i++) {
            JsonObject p = parts.get(i);
            assertEquals(i, p.get("part").getAsInt());
            assertEquals(3, p.get("parts").getAsInt());
            assertEquals(fp, p.get("fingerprint").getAsString());
            r += p.getAsJsonArray("recipes").size();
            t += p.getAsJsonArray("tags").size();
        }
        assertEquals(4500, r);
        assertEquals(1, t);
        assertEquals("{\"id\":\"pack:r0\",\"type\":\"minecraft:crafting_shaped\",\"output\":\"minecraft:torch\",\"count\":4,"
                        + "\"ingredients\":[{\"items\":[\"minecraft:coal\"],\"count\":1},"
                        + "{\"items\":[\"minecraft:stick\"],\"tag\":\"c:rods/wooden\",\"count\":1}]}",
                parts.get(0).getAsJsonArray("recipes").get(0).toString());

        byte[] packed = RecipeExport.gzip(parts.get(0).toString());
        assertTrue(packed.length < 1_000_000);
        try (GZIPInputStream z = new GZIPInputStream(new ByteArrayInputStream(packed))) {
            JsonElement back = JsonParser.parseString(new String(z.readAllBytes(), StandardCharsets.UTF_8));
            assertEquals(parts.get(0), back);
        }
    }
}
