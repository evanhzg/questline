package questline.link;

import net.minecraft.server.level.ServerPlayer;
import net.neoforged.bus.api.IEventBus;
import net.neoforged.fml.ModContainer;
import net.neoforged.fml.ModList;
import net.neoforged.fml.common.Mod;
import net.neoforged.fml.config.ModConfig;
import net.neoforged.neoforge.common.NeoForge;
import net.neoforged.neoforge.event.RegisterCommandsEvent;
import net.neoforged.neoforge.event.entity.player.AdvancementEvent;
import net.neoforged.neoforge.event.entity.player.PlayerEvent;
import net.neoforged.neoforge.event.entity.player.PlayerInteractEvent;
import net.neoforged.neoforge.event.server.ServerStartedEvent;
import net.neoforged.neoforge.event.server.ServerStoppingEvent;
import net.neoforged.neoforge.event.tick.ServerTickEvent;
import net.neoforged.neoforge.network.event.RegisterPayloadHandlersEvent;

/**
 * Questline Link: the server half (also inside single player's integrated server). It works alone,
 * so players without the client mod still get /ql and the answers in chat.
 */
@Mod(QuestlineLinkIds.MOD_ID)
public final class QuestlineLink {
    public QuestlineLink(IEventBus modBus, ModContainer container) {
        container.registerConfig(ModConfig.Type.SERVER, LinkConfig.SPEC);
        modBus.addListener(QuestlineLink::registerPayloads);

        LinkServer link = new LinkServer(new Api(LinkConfig::url, LinkConfig::token),
                Lang.load(QuestlineLink.class.getClassLoader()));
        // FTB Quests' classes are touched only when it is installed.
        if (ModList.get().isLoaded("ftbquests")) link.useQuests(FtbQuestsBridge.install(link));

        IEventBus game = NeoForge.EVENT_BUS;
        game.addListener((RegisterCommandsEvent e) -> QlCommand.register(e.getDispatcher(), e.getBuildContext(), link));
        game.addListener((ServerStartedEvent e) -> link.start(e.getServer()));
        game.addListener((ServerStoppingEvent e) -> link.stop());
        game.addListener((ServerTickEvent.Post e) -> link.ghosts().tick(e.getServer()));
        game.addListener((PlayerInteractEvent.RightClickBlock e) -> link.remote().rightClickBlock(e));
        game.addListener((PlayerInteractEvent.RightClickItem e) -> link.remote().rightClickItem(e));
        game.addListener((PlayerInteractEvent.LeftClickBlock e) -> link.remote().leftClickBlock(e));
        game.addListener((PlayerEvent.PlayerLoggedInEvent e) -> {
            if (e.getEntity() instanceof ServerPlayer p) link.login(p);
        });
        game.addListener((PlayerEvent.PlayerLoggedOutEvent e) -> {
            if (e.getEntity() instanceof ServerPlayer p) link.logout(p);
        });
        game.addListener((PlayerEvent.PlayerChangedDimensionEvent e) -> {
            if (e.getEntity() instanceof ServerPlayer p) link.changedDimension(p);
        });
        game.addListener((AdvancementEvent.AdvancementEarnEvent e) -> {
            // Advancements with no display are recipe unlocks and other bookkeeping: not sent.
            if (e.getEntity() instanceof ServerPlayer p && e.getAdvancement().value().display().isPresent())
                link.advancement(p, e.getAdvancement().id().toString());
        });
    }

    private static void registerPayloads(RegisterPayloadHandlersEvent e) {
        // Optional: a client without the mod joins as usual and gets no HUD.
        e.registrar("1").optional().playToClient(HudPayload.TYPE, HudPayload.STREAM_CODEC,
                (payload, ctx) -> HudState.accept(payload));
        // Ghost structures (5.15): only clients with the mod draw them.
        e.registrar("1").optional().playToClient(GhostPayload.TYPE, GhostPayload.STREAM_CODEC,
                (payload, ctx) -> GhostState.accept(payload));
    }
}
