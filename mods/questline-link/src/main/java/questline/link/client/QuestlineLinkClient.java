package questline.link.client;

import com.mojang.blaze3d.platform.InputConstants;
import net.minecraft.client.DeltaTracker;
import net.minecraft.client.KeyMapping;
import net.minecraft.client.Minecraft;
import net.minecraft.client.gui.Font;
import net.minecraft.client.gui.GuiGraphics;
import net.minecraft.network.chat.Component;
import net.minecraft.resources.ResourceLocation;
import net.neoforged.api.distmarker.Dist;
import net.neoforged.bus.api.IEventBus;
import net.neoforged.fml.common.Mod;
import net.neoforged.neoforge.client.event.ClientPlayerNetworkEvent;
import net.neoforged.neoforge.client.event.ClientTickEvent;
import net.neoforged.neoforge.client.event.RegisterGuiLayersEvent;
import net.neoforged.neoforge.client.event.RegisterKeyMappingsEvent;
import net.neoforged.neoforge.client.settings.KeyConflictContext;
import net.neoforged.neoforge.common.NeoForge;
import org.lwjgl.glfw.GLFW;
import questline.link.GhostPayload;
import questline.link.GhostState;
import questline.link.HudPayload;
import questline.link.HudState;
import questline.link.QuestlineLinkIds;

import java.util.ArrayList;
import java.util.List;

import static questline.link.QuestlineLinkIds.hud;

/**
 * The client half: a small HUD in the top left corner with the step the server sent (the quest,
 * its chapter, its progress and the book's), shown or hidden with a key (H by default, under
 * Controls > Questline Link). Draws through NeoForge's GUI layers only: nothing is injected.
 */
@Mod(value = QuestlineLinkIds.MOD_ID, dist = Dist.CLIENT)
public final class QuestlineLinkClient {
    static final KeyMapping TOGGLE = new KeyMapping("key." + QuestlineLinkIds.MOD_ID + ".toggle_hud",
            KeyConflictContext.IN_GAME, InputConstants.Type.KEYSYM, GLFW.GLFW_KEY_H,
            "key.categories." + QuestlineLinkIds.MOD_ID);

    private static final int PAD = 4;
    private static final int GOLD = 0xFFE0B050;
    private static final int TEXT = 0xFFFFFFFF;
    private static final int DIM = 0xFFB0B0B0;
    private static final int BACK = 0x90000000;
    private static final int WIDTH = 180;

    public QuestlineLinkClient(IEventBus modBus) {
        modBus.addListener((RegisterKeyMappingsEvent e) -> e.register(TOGGLE));
        modBus.addListener((RegisterGuiLayersEvent e) -> e.registerAboveAll(
                ResourceLocation.fromNamespaceAndPath(QuestlineLinkIds.MOD_ID, "hud"), QuestlineLinkClient::render));
        NeoForge.EVENT_BUS.addListener((ClientTickEvent.Post e) -> onTick());
        NeoForge.EVENT_BUS.addListener((ClientPlayerNetworkEvent.LoggingOut e) -> {
            HudState.clear();
            GhostState.clear();
        });
        NeoForge.EVENT_BUS.addListener(GhostRenderer::render);
    }

    private static void onTick() {
        Minecraft mc = Minecraft.getInstance();
        while (TOGGLE.consumeClick()) {
            boolean on = HudState.toggle();
            if (mc.player != null) mc.player.displayClientMessage(Component.translatable(hud(on ? "on" : "off")), true);
        }
    }

    private static void render(GuiGraphics g, DeltaTracker delta) {
        Minecraft mc = Minecraft.getInstance();
        HudPayload p = HudState.last();
        // Nothing until a server with the mod sends a step: on other servers the HUD stays away.
        if (p == null || !HudState.visible() || mc.options.hideGui || mc.getDebugOverlay().showDebugScreen()) return;
        Font font = mc.font;
        List<Line> lines = new ArrayList<>();
        lines.add(new Line(Component.translatable(hud("title")), GOLD));
        if (p.none()) {
            lines.add(new Line(Component.translatable(hud("none")), TEXT));
        } else {
            lines.add(new Line(Component.translatable(hud("step"), p.title()), TEXT));
            lines.add(new Line(Component.translatable(hud("chapter"), p.chapter()), DIM));
            if (p.questPercent() >= 0)
                lines.add(new Line(Component.translatable(hud("quest_progress"), p.questPercent()), DIM));
        }
        if (p.required() > 0) lines.add(new Line(Component.translatable(hud("book"), p.done(), p.required()), DIM));
        GhostPayload ghost = GhostState.last();
        if (ghost != null)
            lines.add(new Line(Component.translatable(hud("ghost"), ghost.title(), GhostState.built(), ghost.count()), DIM));

        int width = 0;
        for (Line l : lines) width = Math.max(width, Math.min(WIDTH, font.width(l.text())));
        int x = PAD;
        int y = PAD;
        int h = lines.size() * (font.lineHeight + 1) + PAD;
        g.fill(x - 2, y - 2, x + width + 4, y + h - 2, BACK);
        for (Line l : lines) {
            g.drawString(font, font.substrByWidth(l.text(), WIDTH).getString(), x + 1, y, l.color(), true);
            y += font.lineHeight + 1;
        }
    }

    private record Line(Component text, int color) {}
}
