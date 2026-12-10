package questline.link;

import net.minecraft.network.FriendlyByteBuf;
import net.minecraft.network.codec.StreamCodec;
import net.minecraft.network.protocol.common.custom.CustomPacketPayload;
import net.minecraft.resources.ResourceLocation;

import java.util.ArrayList;
import java.util.List;

/**
 * Server to client (5.15): the player's ghost, turned and placed, for the client half to draw. Sent only
 * to that player, and only when their client has the mod (an optional channel). No title means no ghost.
 *
 * @param states each block state as the game writes it ({@code minecraft:furnace[facing=west]})
 * @param blocks x, y, z from {@code origin} and the index in {@code states}, four ints a block
 */
public record GhostPayload(String title, int ox, int oy, int oz, List<String> states, int[] blocks)
        implements CustomPacketPayload {
    public static final Type<GhostPayload> TYPE =
            new Type<>(ResourceLocation.fromNamespaceAndPath(QuestlineLinkIds.MOD_ID, "ghost"));

    public static final StreamCodec<FriendlyByteBuf, GhostPayload> STREAM_CODEC =
            CustomPacketPayload.codec(GhostPayload::write, GhostPayload::read);

    public static final GhostPayload NONE = new GhostPayload("", 0, 0, 0, List.of(), new int[0]);

    /** The most blocks and states a payload carries: Questline's own limits (Capture). */
    private static final int MAX_BLOCKS = Capture.MAX_BLOCKS;
    private static final int MAX_STATES = 4096;

    /** The payload for a placed ghost. */
    static GhostPayload of(Ghost g) {
        Ghost.Draw d = g.draw();
        return new GhostPayload(d.title(), d.ox(), d.oy(), d.oz(), d.states(), d.blocks());
    }

    public boolean none() {
        return title.isEmpty();
    }

    public int count() {
        return blocks.length / 4;
    }

    private void write(FriendlyByteBuf buf) {
        buf.writeUtf(title.length() > 120 ? title.substring(0, 119) + "…" : title, 256);
        buf.writeInt(ox);
        buf.writeInt(oy);
        buf.writeInt(oz);
        buf.writeVarInt(states.size());
        for (String s : states) buf.writeUtf(s, 1024);
        buf.writeVarInt(count());
        // Positions in the build are small and never negative: a byte or two each.
        for (int v : blocks) buf.writeVarInt(v);
    }

    private static GhostPayload read(FriendlyByteBuf buf) {
        String title = buf.readUtf(256);
        int ox = buf.readInt();
        int oy = buf.readInt();
        int oz = buf.readInt();
        int ns = buf.readVarInt();
        if (ns < 0 || ns > MAX_STATES) throw new IllegalArgumentException("too many ghost states: " + ns);
        List<String> states = new ArrayList<>(ns);
        for (int i = 0; i < ns; i++) states.add(buf.readUtf(1024));
        int n = buf.readVarInt();
        if (n < 0 || n > MAX_BLOCKS) throw new IllegalArgumentException("too many ghost blocks: " + n);
        int[] blocks = new int[n * 4];
        for (int i = 0; i < blocks.length; i++) {
            blocks[i] = buf.readVarInt();
            if (i % 4 == 3 && (blocks[i] < 0 || blocks[i] >= ns))
                throw new IllegalArgumentException("ghost block state out of range");
        }
        return new GhostPayload(title, ox, oy, oz, states, blocks);
    }

    @Override
    public Type<? extends CustomPacketPayload> type() {
        return TYPE;
    }
}
