package questline.link;

import net.minecraft.ChatFormatting;
import net.minecraft.core.BlockPos;
import net.minecraft.core.component.DataComponents;
import net.minecraft.network.chat.Component;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.InteractionHand;
import net.minecraft.world.InteractionResult;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.item.Items;
import net.minecraft.world.item.component.CustomData;
import net.minecraft.world.item.component.ItemLore;
import net.neoforged.neoforge.event.entity.player.PlayerInteractEvent;

import java.util.List;

/**
 * The remote (5.15): a vanilla compass the player marks with {@code /ql remote}, so nobody needs the
 * mod to join and no item is handed out for free. In hand:
 * <ul>
 *   <li>right-click a block: the ghost moves there (its corner on that face);</li>
 *   <li>sneak + right-click a storage block: links it as the ghost's builder storage;</li>
 *   <li>right-click the air: hides or shows the ghost; sneaking, turns it a quarter clockwise;</li>
 *   <li>sneak + left-click a block: removes the ghost (the block is not broken).</li>
 * </ul>
 * Only the server's interact events: nothing in the game is changed.
 */
final class Remote {
    static final String TAG = "questline_remote";

    private final LinkServer link;
    private final Ghosts ghosts;

    Remote(LinkServer link, Ghosts ghosts) {
        this.link = link;
        this.ghosts = ghosts;
    }

    static boolean is(ItemStack s) {
        return s.is(Items.COMPASS) && s.getOrDefault(DataComponents.CUSTOM_DATA, CustomData.EMPTY).contains(TAG);
    }

    /** {@code /ql remote}: marks the compass in the player's main hand. */
    int make(ServerPlayer p) {
        ItemStack held = p.getMainHandItem();
        if (is(held)) {
            link.say(p, "remote.already");
            return 0;
        }
        if (!held.is(Items.COMPASS)) {
            link.say(p, "remote.need_compass");
            return 0;
        }
        // Only one compass of a stack becomes the remote.
        ItemStack remote = held.split(1);
        CustomData.update(DataComponents.CUSTOM_DATA, remote, tag -> tag.putBoolean(TAG, true));
        remote.set(DataComponents.CUSTOM_NAME, link.msg(p, QuestlineLinkIds.cmd("remote.name"))
                .withStyle(s -> s.withItalic(false).withColor(ChatFormatting.AQUA)));
        remote.set(DataComponents.LORE, new ItemLore(List.of(
                line(p, "remote.lore_place"), line(p, "remote.lore_link"), line(p, "remote.lore_air"),
                line(p, "remote.lore_remove"))));
        remote.set(DataComponents.ENCHANTMENT_GLINT_OVERRIDE, true);
        if (held.isEmpty()) p.setItemInHand(InteractionHand.MAIN_HAND, remote);
        else if (!p.getInventory().add(remote)) p.drop(remote, false);
        link.say(p, "remote.made");
        return 1;
    }

    private Component line(ServerPlayer p, String key) {
        return link.msg(p, QuestlineLinkIds.cmd(key)).withStyle(s -> s.withItalic(false).withColor(ChatFormatting.GRAY));
    }

    void rightClickBlock(PlayerInteractEvent.RightClickBlock e) {
        if (!(e.getEntity() instanceof ServerPlayer p) || !is(e.getItemStack())) return;
        e.setCanceled(true);
        e.setCancellationResult(InteractionResult.SUCCESS);
        if (e.getHand() != InteractionHand.MAIN_HAND) return;
        Ghosts.Live l = ghosts.of(p.getUUID());
        if (l == null) {
            link.say(p, "ghost.no_ghost");
            return;
        }
        if (p.isShiftKeyDown()) {
            ghosts.linkStorage(p, l, e.getPos().immutable());
            return;
        }
        BlockPos at = e.getPos().relative(e.getFace() == null ? net.minecraft.core.Direction.UP : e.getFace());
        ghosts.moveTo(p, new int[]{at.getX(), at.getY(), at.getZ()});
    }

    void rightClickItem(PlayerInteractEvent.RightClickItem e) {
        if (!(e.getEntity() instanceof ServerPlayer p) || !is(e.getItemStack())) return;
        e.setCanceled(true);
        e.setCancellationResult(InteractionResult.SUCCESS);
        if (e.getHand() != InteractionHand.MAIN_HAND) return;
        Ghosts.Live l = ghosts.of(p.getUUID());
        if (l == null) {
            link.say(p, "ghost.no_ghost");
            return;
        }
        if (p.isShiftKeyDown()) ghosts.turn(p, 1);
        else ghosts.hide(p, !l.ghost().hidden);
    }

    void leftClickBlock(PlayerInteractEvent.LeftClickBlock e) {
        if (!(e.getEntity() instanceof ServerPlayer p) || !is(e.getItemStack()) || !p.isShiftKeyDown()) return;
        e.setCanceled(true);
        if (e.getAction() == PlayerInteractEvent.LeftClickBlock.Action.START && ghosts.of(p.getUUID()) != null)
            ghosts.remove(p);
    }
}
