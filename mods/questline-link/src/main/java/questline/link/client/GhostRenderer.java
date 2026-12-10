package questline.link.client;

import com.mojang.blaze3d.vertex.PoseStack;
import com.mojang.blaze3d.vertex.VertexConsumer;
import net.minecraft.client.Camera;
import net.minecraft.client.Minecraft;
import net.minecraft.client.multiplayer.ClientLevel;
import net.minecraft.client.renderer.LightTexture;
import net.minecraft.client.renderer.MultiBufferSource;
import net.minecraft.client.renderer.Sheets;
import net.minecraft.client.renderer.block.BlockRenderDispatcher;
import net.minecraft.client.renderer.texture.OverlayTexture;
import net.minecraft.commands.arguments.blocks.BlockStateParser;
import net.minecraft.core.BlockPos;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.world.level.block.state.BlockState;
import net.minecraft.world.phys.Vec3;
import net.neoforged.neoforge.client.event.RenderLevelStageEvent;
import net.neoforged.neoforge.client.model.data.ModelData;
import questline.link.GhostPayload;
import questline.link.GhostState;

/**
 * Draws the player's ghost (5.15): each block not built yet, see-through, through NeoForge's level
 * render event only. The lowest layer still to build is drawn stronger; a block where something else
 * stands is tinted red. Nothing touches the world: the ghost is light, with no collision.
 */
final class GhostRenderer {
    /** Blocks farther than this from the camera are not drawn. */
    private static final double RANGE = 64;
    private static final int LAYER_ALPHA = 150;
    private static final int OTHER_ALPHA = 60;

    private static GhostPayload parsedFor;
    private static BlockState[] parsed = new BlockState[0];

    private GhostRenderer() {}

    static void render(RenderLevelStageEvent e) {
        if (e.getStage() != RenderLevelStageEvent.Stage.AFTER_PARTICLES) return;
        GhostPayload g = GhostState.last();
        Minecraft mc = Minecraft.getInstance();
        ClientLevel level = mc.level;
        if (g == null || level == null || e.getPoseStack() == null) return;
        BlockState[] states = states(g);

        // First pass: what is built, and the lowest layer with something left.
        BlockPos.MutableBlockPos at = new BlockPos.MutableBlockPos();
        int[] b = g.blocks();
        int built = 0;
        int layer = Integer.MAX_VALUE;
        for (int i = 0; i < b.length; i += 4) {
            BlockState want = states[b[i + 3]];
            at.set(g.ox() + b[i], g.oy() + b[i + 1], g.oz() + b[i + 2]);
            if (want == null || level.getBlockState(at).is(want.getBlock())) built++;
            else layer = Math.min(layer, b[i + 1]);
        }
        GhostState.built(built);
        if (layer == Integer.MAX_VALUE) return;

        Camera camera = e.getCamera();
        Vec3 cam = camera.getPosition();
        PoseStack pose = e.getPoseStack();
        MultiBufferSource.BufferSource buffers = mc.renderBuffers().bufferSource();
        BlockRenderDispatcher blocks = mc.getBlockRenderer();
        for (int i = 0; i < b.length; i += 4) {
            BlockState want = states[b[i + 3]];
            if (want == null) continue;
            int x = g.ox() + b[i];
            int y = g.oy() + b[i + 1];
            int z = g.oz() + b[i + 2];
            if (cam.distanceToSqr(x + 0.5, y + 0.5, z + 0.5) > RANGE * RANGE) continue;
            BlockState have = level.getBlockState(at.set(x, y, z));
            if (have.is(want.getBlock())) continue;
            boolean blocked = !have.isAir() && !have.canBeReplaced();
            int alpha = b[i + 1] == layer ? LAYER_ALPHA : OTHER_ALPHA;
            pose.pushPose();
            pose.translate(x - cam.x, y - cam.y, z - cam.z);
            // Slightly smaller, so the ghost never hides the faces of what is already built.
            pose.translate(0.02, 0.02, 0.02);
            pose.scale(0.96f, 0.96f, 0.96f);
            MultiBufferSource tinted = type -> new Tinted(buffers.getBuffer(type), alpha, blocked);
            try {
                blocks.renderSingleBlock(want, pose, tinted, LightTexture.FULL_BRIGHT, OverlayTexture.NO_OVERLAY,
                        ModelData.EMPTY, Sheets.translucentCullBlockSheet());
            } catch (RuntimeException ignored) {
                // A block whose model will not draw out of the world: left out.
            }
            pose.popPose();
        }
        buffers.endBatch();
    }

    /** The payload's states as the game's, parsed once per payload; null for a block this game lacks. */
    private static BlockState[] states(GhostPayload g) {
        if (g == parsedFor) return parsed;
        BlockState[] out = new BlockState[g.states().size()];
        for (int i = 0; i < out.length; i++) {
            try {
                out[i] = BlockStateParser.parseForBlock(BuiltInRegistries.BLOCK.asLookup(), g.states().get(i), false)
                        .blockState();
            } catch (Exception ignored) {
                out[i] = null;
            }
        }
        parsedFor = g;
        parsed = out;
        return out;
    }

    /** Passes vertices on with their alpha scaled, and red when something stands in the ghost's way. */
    private record Tinted(VertexConsumer to, int alpha, boolean red) implements VertexConsumer {
        @Override
        public VertexConsumer addVertex(float x, float y, float z) {
            to.addVertex(x, y, z);
            return this;
        }

        @Override
        public VertexConsumer setColor(int r, int g, int b, int a) {
            if (red) to.setColor(255, g / 3, b / 3, a * alpha / 255);
            else to.setColor(r * 3 / 4 + 40, g * 3 / 4 + 50, Math.min(255, b * 3 / 4 + 80), a * alpha / 255);
            return this;
        }

        @Override
        public VertexConsumer setUv(float u, float v) {
            to.setUv(u, v);
            return this;
        }

        @Override
        public VertexConsumer setUv1(int u, int v) {
            to.setUv1(u, v);
            return this;
        }

        @Override
        public VertexConsumer setUv2(int u, int v) {
            to.setUv2(u, v);
            return this;
        }

        @Override
        public VertexConsumer setNormal(float x, float y, float z) {
            to.setNormal(x, y, z);
            return this;
        }
    }
}
