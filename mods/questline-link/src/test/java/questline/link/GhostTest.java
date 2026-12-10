package questline.link;

import com.google.gson.JsonParser;
import org.junit.jupiter.api.Test;

import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

class GhostTest {
    /** A 3 wide, 1 deep, 2 high build: stone at x 0 to 2, a furnace facing south on top of x 0. */
    private static final String REPLY = """
            {"key":"smelter","title":"Smelter","structure":{"format":1,"size":[3,2,1],
             "palette":[{"block":"minecraft:stone"},{"block":"minecraft:furnace","props":{"facing":"south","lit":"false"}}],
             "blocks":[[0,0,0,0],[1,0,0,0],[2,0,0,0],[0,1,0,1]]},
             "materials":[{"item":"minecraft:stone","count":3},{"item":"minecraft:furnace","count":1}]}""";

    private static Ghost ghost() {
        Ghost g = Ghost.parse(JsonParser.parseString(REPLY).getAsJsonObject());
        assertNotNull(g);
        return g;
    }

    private static Capture.State st(String block, String... kv) {
        Map<String, String> p = new HashMap<>();
        for (int i = 0; i < kv.length; i += 2) p.put(kv[i], kv[i + 1]);
        return new Capture.State(block, p);
    }

    @Test
    void readsQuestlinesReply() {
        Ghost g = ghost();
        assertEquals("smelter", g.key);
        assertEquals(4, g.parts.size());
        assertEquals(List.of(new Ghost.Need("minecraft:stone", 3), new Ghost.Need("minecraft:furnace", 1)), g.needs);
        assertNull(Ghost.parse(JsonParser.parseString("{\"key\":\"x\"}").getAsJsonObject()));
    }

    @Test
    void placesAtItsOriginBottomFirst() {
        Ghost g = ghost();
        g.moveTo(new int[]{10, 64, -5});
        List<Ghost.Placed> p = g.placed();
        assertEquals(new Ghost.Placed(10, 64, -5, st("minecraft:stone"), null), p.get(0));
        assertEquals(12, p.get(2).x());
        assertEquals(65, p.get(3).y());
    }

    @Test
    void turnsPositionsAndDirections() {
        Ghost g = ghost();
        g.turnBy(1);
        assertEquals(1, g.turnedX());
        assertEquals(3, g.turnedZ());
        // A row along x becomes a row along z; the furnace now faces west.
        List<Ghost.Placed> p = g.placed();
        assertEquals(List.of(0, 0, 0), p.stream().filter(b -> b.y() == 0).map(Ghost.Placed::x).toList());
        assertEquals(List.of(0, 1, 2), p.stream().filter(b -> b.y() == 0).map(Ghost.Placed::z).toList());
        assertEquals("west", p.get(3).state().props().get("facing"));
        g.turnBy(-2);
        assertEquals(3, g.turns);
        assertEquals("east", g.placed().get(3).state().props().get("facing"));
    }

    @Test
    void turnsAxesRotationsAndSides() {
        assertEquals("z", Ghost.turn(st("minecraft:oak_log", "axis", "x"), 1).props().get("axis"));
        assertEquals("y", Ghost.turn(st("minecraft:oak_log", "axis", "y"), 1).props().get("axis"));
        assertEquals("x", Ghost.turn(st("minecraft:oak_log", "axis", "x"), 2).props().get("axis"));
        assertEquals("2", Ghost.turn(st("minecraft:oak_sign", "rotation", "14"), 1).props().get("rotation"));
        Capture.State fence = Ghost.turn(st("minecraft:oak_fence", "north", "true", "east", "false"), 1);
        assertEquals("true", fence.props().get("east"));
        assertEquals("false", fence.props().get("south"));
        assertEquals("up", Ghost.turnSide("up", 1));
    }

    @Test
    void knowsWhenItIsBuilt() {
        Ghost g = ghost();
        Map<String, Capture.State> world = new HashMap<>();
        assertEquals(new Ghost.Progress(0, 4), g.progress(Capture.of(world)));
        for (int x = 0; x < 3; x++) world.put(x + ",0,0", st("minecraft:stone"));
        // A furnace facing the wrong way does not count; lit or not does not matter.
        world.put("0,1,0", st("minecraft:furnace", "facing", "north", "lit", "true"));
        assertEquals(new Ghost.Progress(3, 4), g.progress(Capture.of(world)));
        world.put("0,1,0", st("minecraft:furnace", "facing", "south", "lit", "true"));
        assertTrue(g.progress(Capture.of(world)).done());
    }

    @Test
    void countsOnlyWhatThePlayerChoosesAsBuilt() {
        // The game works out a stair's shape, a door's hinge and a chest's half from the neighbours.
        assertTrue(Ghost.matches(st("minecraft:oak_stairs", "facing", "east", "shape", "straight"),
                st("minecraft:oak_stairs", "facing", "east", "shape", "inner_left")));
        assertTrue(Ghost.matches(st("minecraft:oak_door", "half", "lower", "hinge", "left"),
                st("minecraft:oak_door", "half", "lower", "hinge", "right")));
        assertTrue(Ghost.matches(st("minecraft:chest", "type", "single"), st("minecraft:chest", "type", "left")));
        assertTrue(Ghost.matches(st("minecraft:oak_sign", "rotation", "4"), st("minecraft:oak_sign", "rotation", "5")));
        // Which way it faces, its half and a slab's type are the player's.
        assertFalse(Ghost.matches(st("minecraft:oak_stairs", "facing", "east"), st("minecraft:oak_stairs", "facing", "west")));
        assertFalse(Ghost.matches(st("minecraft:oak_stairs", "half", "top"), st("minecraft:oak_stairs", "half", "bottom")));
        assertFalse(Ghost.matches(st("minecraft:oak_slab", "type", "top"), st("minecraft:oak_slab", "type", "bottom")));
        assertFalse(Ghost.matches(st("minecraft:oak_slab"), st("minecraft:oak_planks")));
    }

    @Test
    void countsItemsAsTheWebsiteDoes() {
        assertEquals(1, Ghost.cost(st("minecraft:oak_door", "half", "lower")));
        assertEquals(0, Ghost.cost(st("minecraft:oak_door", "half", "upper")));
        assertEquals(0, Ghost.cost(st("minecraft:red_bed", "part", "head")));
        assertEquals(2, Ghost.cost(st("minecraft:stone_slab", "type", "double")));
        // A door takes one item for both halves.
        List<Ghost.Placed> door = List.of(
                new Ghost.Placed(0, 0, 0, st("minecraft:oak_door", "half", "lower"), null),
                new Ghost.Placed(0, 1, 0, st("minecraft:oak_door", "half", "upper"), null));
        assertEquals(Map.of(), Ghost.missing(door, Map.of("minecraft:oak_door", 1), p -> p.state().block()));
    }

    @Test
    void plansTheBuilderStorage() {
        Ghost g = ghost();
        Map<String, Capture.State> world = new HashMap<>();
        world.put("1,0,0", st("minecraft:stone"));
        world.put("2,0,0", st("minecraft:dirt"));
        // Dirt is in the way and not replaceable: left out; grass would be replaced.
        List<Ghost.Placed> todo = g.todo(Capture.of(world), s -> s.block().equals("minecraft:short_grass"));
        assertEquals(2, todo.size());
        Map<String, Integer> held = Map.of("minecraft:stone", 1);
        assertEquals(Map.of("minecraft:furnace", 1),
                Ghost.missing(todo, held, p -> p.state().block()));
        assertEquals(Map.of(), Ghost.missing(todo, Map.of("minecraft:stone", 5, "minecraft:furnace", 1),
                p -> p.state().block()));
    }
}
