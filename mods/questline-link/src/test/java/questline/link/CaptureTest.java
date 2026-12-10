package questline.link;

import com.google.gson.JsonObject;
import com.google.gson.JsonParser;
import org.junit.jupiter.api.Test;

import java.util.HashMap;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertArrayEquals;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;

/** The capture body matches what Questline takes (captureInput in apps/web/lib/structures.ts). */
class CaptureTest {
    private static final Capture.State STONE = new Capture.State("minecraft:stone", Map.of());

    @Test
    void readsTheBoxBottomUpWithEachStateOnce() {
        Map<String, Capture.State> at = new HashMap<>();
        at.put("10,64,-5", STONE);
        at.put("11,64,-5", STONE);
        at.put("11,65,-4", new Capture.State("minecraft:furnace", Map.of("lit", "false", "facing", "north")));
        Capture.Box box = Capture.Box.of(new int[] {11, 65, -4}, new int[] {10, 64, -5});
        Capture.Result r = Capture.read("stone-box", "Steve", box, Capture.of(at));
        assertNull(r.error());
        assertEquals(3, r.blocks());
        assertEquals(JsonParser.parseString("""
                {"build":"stone-box","player":"Steve","format":1,"size":[2,2,2],
                 "palette":[{"block":"minecraft:stone"},
                            {"block":"minecraft:furnace","props":{"facing":"north","lit":"false"}}],
                 "blocks":[[0,0,0,0],[1,0,0,0],[1,1,1,1]]}"""), r.body());
    }

    @Test
    void saysWhyNot() {
        Capture.Box small = Capture.Box.of(new int[] {0, 0, 0}, new int[] {1, 1, 1});
        assertEquals("capture.bad_key", Capture.read("Stone Box", null, small, Capture.of(Map.of())).error());
        assertEquals("capture.empty", Capture.read("stone-box", null, small, Capture.of(Map.of())).error());
        Capture.Box big = Capture.Box.of(new int[] {0, 0, 0}, new int[] {64, 0, 0});
        Capture.Result r = Capture.read("stone-box", null, big, Capture.of(Map.of()));
        assertEquals("capture.too_big", r.error());
        assertArrayEquals(new Object[] {65, 1, 1, 64}, r.args());
        // A full 64-block cube is more than Questline takes.
        Capture.Box cube = Capture.Box.of(new int[] {0, 0, 0}, new int[] {63, 63, 63});
        assertEquals("capture.too_many", Capture.read("stone-box", null, cube, (x, y, z) -> STONE).error());
    }

    @Test
    void readsQuestlinesError() {
        JsonObject o = new JsonObject();
        o.addProperty("error", "no build \"x\" in the library");
        assertEquals("no build \"x\" in the library", Capture.error(o));
        assertEquals("?", Capture.error(new JsonObject()));
    }
}
