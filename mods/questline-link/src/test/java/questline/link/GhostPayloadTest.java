package questline.link;

import com.google.gson.JsonParser;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

/** What the client half is sent to draw a ghost (GhostPayload carries it as is). */
class GhostPayloadTest {
    @Test
    void carriesTheTurnedGhostFromItsOrigin() {
        Ghost g = Ghost.parse(JsonParser.parseString("""
                {"key":"k","title":"Smelter","structure":{"format":1,"size":[2,1,1],
                 "palette":[{"block":"minecraft:furnace","props":{"lit":"false","facing":"south"}}],
                 "blocks":[[0,0,0,0],[1,0,0,0]]}}""").getAsJsonObject());
        assertNotNull(g);
        g.moveTo(new int[]{-100, 70, 5});
        g.turnBy(1);
        Ghost.Draw d = g.draw();
        assertEquals("Smelter", d.title());
        assertEquals(-100, d.ox());
        assertEquals(List.of("minecraft:furnace[facing=west,lit=false]"), d.states());
        // Turned a quarter: the row along x now runs along z, from the origin.
        assertArrayEquals(new int[]{0, 0, 0, 0, 0, 0, 1, 0}, d.blocks());
    }

    @Test
    void writesStatesAsCommandsDo() {
        assertEquals("minecraft:stone", Ghost.text(new Capture.State("minecraft:stone", Map.of())));
        assertEquals("a:b[x=1,y=2]", Ghost.text(new Capture.State("a:b", Map.of("y", "2", "x", "1"))));
    }
}
