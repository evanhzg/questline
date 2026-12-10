package questline.link;

import com.google.gson.JsonParser;
import net.minecraft.core.BlockPos;
import net.minecraft.gametest.framework.GameTest;
import net.minecraft.gametest.framework.GameTestHelper;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.item.Items;
import net.minecraft.world.level.block.Blocks;
import net.minecraft.world.level.block.FurnaceBlock;
import net.minecraft.core.Direction;
import net.neoforged.neoforge.gametest.GameTestHolder;
import net.neoforged.neoforge.gametest.PrefixGameTestTemplate;
import net.neoforged.neoforge.items.IItemHandler;
import net.neoforged.neoforge.items.ItemHandlerHelper;

/**
 * The builder storage in a real world (5.15): {@code ./gradlew runGameTestServer}. Each test is a
 * flat 8×4×8 box; the ghost's corner is at (2, 1, 2) inside it.
 */
@GameTestHolder(QuestlineLinkIds.MOD_ID)
@PrefixGameTestTemplate(false)
public final class GhostGameTests {
    /** Three stone in a row, a furnace facing south on the first, a door at the end. */
    private static final String SMELTER = """
            {"key":"smelter","title":"Smelter","structure":{"format":1,"size":[4,2,1],
             "palette":[{"block":"minecraft:stone"},{"block":"minecraft:furnace","props":{"facing":"south","lit":"false"}},
                        {"block":"minecraft:oak_door","props":{"half":"lower","facing":"south","hinge":"left","open":"false","powered":"false"}},
                        {"block":"minecraft:oak_door","props":{"half":"upper","facing":"south","hinge":"left","open":"false","powered":"false"}}],
             "blocks":[[0,0,0,0],[1,0,0,0],[2,0,0,0],[0,1,0,1],[3,0,0,2],[3,1,0,3]]}}""";

    private static Ghost ghost(GameTestHelper h) {
        Ghost g = Ghost.parse(JsonParser.parseString(SMELTER).getAsJsonObject());
        BlockPos at = h.absolutePos(new BlockPos(2, 1, 2));
        g.moveTo(new int[]{at.getX(), at.getY(), at.getZ()});
        return g;
    }

    private static IItemHandler barrel(GameTestHelper h, ItemStack... items) {
        h.setBlock(new BlockPos(0, 1, 0), Blocks.BARREL);
        IItemHandler handler = Builder.storage(h.getLevel(), h.absolutePos(new BlockPos(0, 1, 0)));
        for (ItemStack s : items) ItemHandlerHelper.insertItemStacked(handler, s, false);
        return handler;
    }

    @GameTest(template = "empty")
    public static void buildsFromWhatItHolds(GameTestHelper h) {
        ServerLevel level = h.getLevel();
        ServerPlayer player = h.makeMockServerPlayerInLevel();
        Ghost g = ghost(h);
        IItemHandler storage = barrel(h, new ItemStack(Items.STONE, 5), new ItemStack(Items.FURNACE),
                new ItemStack(Items.OAK_DOOR));
        Builder b = new Builder(level.dimension(), h.absolutePos(new BlockPos(0, 1, 0)));
        h.assertTrue(Builder.near(g, b.pos), "the barrel is near the ghost");

        var todo = b.todo(g, player, level);
        h.assertTrue(todo.size() == 6, "six blocks to place, got " + todo.size());
        h.assertTrue(b.missing(todo, storage).isEmpty(), "nothing missing: " + b.missing(todo, storage));

        int steps = 0;
        Builder.Step step;
        while ((step = b.placeNext(g, player, level, storage)) == Builder.Step.PLACED && steps < 20) steps++;
        h.assertTrue(step == Builder.Step.DONE, "the builder finished, got " + step);
        h.assertTrue(b.placed == 6, "six blocks placed, got " + b.placed);

        h.assertBlockPresent(Blocks.STONE, new BlockPos(2, 1, 2));
        h.assertBlockPresent(Blocks.STONE, new BlockPos(4, 1, 2));
        h.assertBlockProperty(new BlockPos(2, 2, 2), FurnaceBlock.FACING, Direction.SOUTH);
        h.assertBlockPresent(Blocks.OAK_DOOR, new BlockPos(5, 1, 2));
        h.assertBlockPresent(Blocks.OAK_DOOR, new BlockPos(5, 2, 2));
        // It used what it held, one door for both halves: two stone left.
        h.assertTrue(Builder.held(storage).equals(java.util.Map.of("minecraft:stone", 2)),
                "two stone left, got " + Builder.held(storage));
        h.assertTrue(g.progress(Ghosts.reader(level)).done(), "the ghost sees itself built");
        h.succeed();
    }

    @GameTest(template = "empty")
    public static void leavesWhatIsInTheWay(GameTestHelper h) {
        ServerLevel level = h.getLevel();
        ServerPlayer player = h.makeMockServerPlayerInLevel();
        Ghost g = ghost(h);
        // Dirt where the middle stone goes, grass where the last one goes.
        h.setBlock(new BlockPos(3, 1, 2), Blocks.DIRT);
        h.setBlock(new BlockPos(4, 1, 2), Blocks.SHORT_GRASS);
        IItemHandler storage = barrel(h, new ItemStack(Items.STONE, 1));
        Builder b = new Builder(level.dimension(), h.absolutePos(new BlockPos(0, 1, 0)));

        var todo = b.todo(g, player, level);
        h.assertTrue(todo.size() == 5, "the dirt spot is left out, got " + todo.size());
        var missing = b.missing(todo, storage);
        h.assertTrue(missing.equals(java.util.Map.of("minecraft:stone", 1, "minecraft:furnace", 1,
                "minecraft:oak_door", 1)), "it says what it lacks: " + missing);
        h.assertBlockPresent(Blocks.DIRT, new BlockPos(3, 1, 2));
        h.succeed();
    }

    /** Stands in for a claim mod: refuses any block placed at one spot. */
    public static final class Claim {
        final BlockPos refused;

        Claim(BlockPos refused) {
            this.refused = refused;
        }

        @net.neoforged.bus.api.SubscribeEvent
        public void onPlace(net.neoforged.neoforge.event.level.BlockEvent.EntityPlaceEvent e) {
            if (e.getPos().equals(refused)) e.setCanceled(true);
        }
    }

    @GameTest(template = "empty")
    public static void respectsClaims(GameTestHelper h) {
        ServerLevel level = h.getLevel();
        ServerPlayer player = h.makeMockServerPlayerInLevel();
        Ghost g = ghost(h);
        IItemHandler storage = barrel(h, new ItemStack(Items.STONE, 3));
        Builder b = new Builder(level.dimension(), h.absolutePos(new BlockPos(0, 1, 0)));
        Claim claim = new Claim(h.absolutePos(new BlockPos(2, 1, 2)));
        net.neoforged.neoforge.common.NeoForge.EVENT_BUS.register(claim);
        try {
            // The first stone's spot is claimed: put back, refunded, and the next spot is built instead.
            h.assertTrue(b.placeNext(g, player, level, storage) == Builder.Step.PLACED, "a stone placed");
            h.assertBlockPresent(Blocks.AIR, new BlockPos(2, 1, 2));
            h.assertBlockPresent(Blocks.STONE, new BlockPos(3, 1, 2));
            h.assertTrue(Builder.held(storage).equals(java.util.Map.of("minecraft:stone", 2)),
                    "the refused stone went back, got " + Builder.held(storage));
            h.assertTrue(b.refused.size() == 1, "the claimed spot is not tried again");
            h.assertTrue(b.todo(g, player, level).stream().noneMatch(p -> p.x() == claim.refused.getX()
                    && p.y() == claim.refused.getY() && p.z() == claim.refused.getZ()), "left out of the plan");
        } finally {
            net.neoforged.neoforge.common.NeoForge.EVENT_BUS.unregister(claim);
        }
        h.succeed();
    }

    @GameTest(template = "empty")
    public static void stopsWhenItRunsShort(GameTestHelper h) {
        ServerLevel level = h.getLevel();
        ServerPlayer player = h.makeMockServerPlayerInLevel();
        Ghost g = ghost(h);
        IItemHandler storage = barrel(h, new ItemStack(Items.STONE, 1));
        Builder b = new Builder(level.dimension(), h.absolutePos(new BlockPos(0, 1, 0)));
        h.assertTrue(b.placeNext(g, player, level, storage) == Builder.Step.PLACED, "one stone placed");
        h.assertTrue(b.placeNext(g, player, level, storage) == Builder.Step.LACKING, "then it lacks stone");
        h.assertBlockPresent(Blocks.AIR, new BlockPos(3, 1, 2));
        h.succeed();
    }
}
