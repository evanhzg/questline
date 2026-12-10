package questline.link;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

class GhostStoreTest {
    @Test
    void keepsGhostsAcrossRestarts(@TempDir Path dir) throws Exception {
        Path file = dir.resolve("questline_link/ghosts.json");
        UUID a = UUID.randomUUID();
        UUID b = UUID.randomUUID();
        GhostStore store = new GhostStore(file).load();
        assertTrue(store.put(a, new GhostStore.Saved("smelter", "minecraft:overworld", new int[]{1, -2, 3}, 3, true,
                new int[]{4, 5, 6})));
        assertTrue(store.put(b, new GhostStore.Saved("farm", "minecraft:the_nether", new int[]{0, 0, 0}, 0, false, null)));
        assertTrue(store.put(b, null));

        GhostStore again = new GhostStore(file).load();
        GhostStore.Saved s = again.get(a);
        assertEquals("smelter", s.key());
        assertArrayEquals(new int[]{1, -2, 3}, s.origin());
        assertEquals(3, s.turns());
        assertTrue(s.hidden());
        assertArrayEquals(new int[]{4, 5, 6}, s.storage());
        assertNull(again.get(b));
    }

    @Test
    void leavesOutBrokenEntries(@TempDir Path dir) throws Exception {
        Path file = dir.resolve("ghosts.json");
        UUID a = UUID.randomUUID();
        Files.writeString(file, "{\"" + a + "\":{\"key\":\"Bad Key\",\"level\":\"x\",\"origin\":[0,0,0],\"turns\":0},"
                + "\"not-a-uuid\":{\"key\":\"ok\",\"level\":\"x\",\"origin\":[0,0,0],\"turns\":0}}");
        GhostStore store = new GhostStore(file).load();
        assertNull(store.get(a));
        Files.writeString(file, "not json");
        assertNull(new GhostStore(file).load().get(a));
    }
}
