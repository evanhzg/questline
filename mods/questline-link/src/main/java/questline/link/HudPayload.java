package questline.link;

import net.minecraft.network.FriendlyByteBuf;
import net.minecraft.network.codec.StreamCodec;
import net.minecraft.network.protocol.common.custom.CustomPacketPayload;
import net.minecraft.resources.ResourceLocation;

/**
 * Server to client: what the HUD shows. Sent only to players whose client has the mod (an optional
 * channel), so players without it can still join. An empty {@code quest} means no quest is open.
 *
 * @param questPercent the quest's progress in FTB Quests, or -1 when unknown
 */
public record HudPayload(String quest, String title, String chapter, int questPercent, int done, int required)
        implements CustomPacketPayload {
    public static final Type<HudPayload> TYPE =
            new Type<>(ResourceLocation.fromNamespaceAndPath(QuestlineLinkIds.MOD_ID, "hud"));

    public static final StreamCodec<FriendlyByteBuf, HudPayload> STREAM_CODEC =
            CustomPacketPayload.codec(HudPayload::write, HudPayload::read);

    private static final int MAX = 256;

    private void write(FriendlyByteBuf buf) {
        buf.writeUtf(quest, MAX);
        buf.writeUtf(cut(title), MAX);
        buf.writeUtf(cut(chapter), MAX);
        buf.writeVarInt(questPercent + 1);
        buf.writeVarInt(done);
        buf.writeVarInt(required);
    }

    private static HudPayload read(FriendlyByteBuf buf) {
        return new HudPayload(buf.readUtf(MAX), buf.readUtf(MAX), buf.readUtf(MAX),
                buf.readVarInt() - 1, buf.readVarInt(), buf.readVarInt());
    }

    private static String cut(String s) {
        return s.length() > 120 ? s.substring(0, 119) + "…" : s;
    }

    public boolean none() {
        return quest.isEmpty();
    }

    @Override
    public Type<? extends CustomPacketPayload> type() {
        return TYPE;
    }
}
