package questline.link;

import com.mojang.brigadier.exceptions.CommandSyntaxException;
import net.minecraft.commands.arguments.blocks.BlockStateParser;
import net.minecraft.core.BlockPos;
import net.minecraft.core.Direction;
import net.minecraft.core.particles.ParticleTypes;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.network.chat.Component;
import net.minecraft.network.chat.MutableComponent;
import net.minecraft.resources.ResourceKey;
import net.minecraft.server.level.ServerLevel;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.sounds.SoundSource;
import net.minecraft.world.item.Item;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.item.Items;
import net.minecraft.world.level.Level;
import net.minecraft.world.level.block.SoundType;
import net.minecraft.world.level.block.state.BlockState;
import net.neoforged.neoforge.capabilities.Capabilities;
import net.neoforged.neoforge.common.util.BlockSnapshot;
import net.neoforged.neoforge.event.EventHooks;
import net.neoforged.neoforge.items.IItemHandler;

import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * The builder storage (5.15): a container linked to a player's ghost. Once it holds every block the
 * ghost still needs, it builds the ghost block by block, bottom layer first, taking each block out of
 * itself. It builds only while its player is online, only where they may build (spawn protection, the
 * world border, adventure mode, and any claim mod through NeoForge's place event), and only on air or
 * what a block placed by hand would replace (grass, snow, water). Anything else is left for the player.
 */
final class Builder {
    /** Blocks placed a second. */
    static final int PER_SECOND = 10;
    /** How far from the ghost's box the storage may stand. */
    static final int REACH = 16;

    final ResourceKey<Level> level;
    final BlockPos pos;
    boolean building;
    /** The last "still needs" told, so the player hears only of changes. */
    String told = "";
    /** Spots refused by a claim or by spawn protection: not tried again. */
    final Set<Long> refused = new HashSet<>();
    int placed;
    private final Map<String, BlockState> states = new HashMap<>();

    Builder(ResourceKey<Level> level, BlockPos pos) {
        this.level = level;
        this.pos = pos.immutable();
    }

    /** True when the storage stands within {@link #REACH} of the ghost's box. */
    static boolean near(Ghost g, BlockPos at) {
        int x1 = g.origin[0] - REACH, y1 = g.origin[1] - REACH, z1 = g.origin[2] - REACH;
        int x2 = g.origin[0] + g.turnedX() + REACH, y2 = g.origin[1] + g.sy + REACH, z2 = g.origin[2] + g.turnedZ() + REACH;
        return at.getX() >= x1 && at.getX() <= x2 && at.getY() >= y1 && at.getY() <= y2 && at.getZ() >= z1
                && at.getZ() <= z2;
    }

    static IItemHandler storage(ServerLevel level, BlockPos at) {
        return level.isLoaded(at) ? level.getCapability(Capabilities.ItemHandler.BLOCK, at, null) : null;
    }

    /** The game's block state for a ghost block, or null when this game lacks the block. */
    BlockState state(Capture.State s) {
        return states.computeIfAbsent(Ghost.text(s), text -> {
            try {
                return BlockStateParser.parseForBlock(BuiltInRegistries.BLOCK.asLookup(), text, false).blockState();
            } catch (CommandSyntaxException | RuntimeException e) {
                return null;
            }
        });
    }

    /** The item that places a ghost block, or null when the player places it by hand (a cable part, water). */
    Item item(Ghost.Placed p) {
        if (p.item() != null) return null;
        BlockState s = state(p.state());
        if (s == null) return null;
        Item item = s.getBlock().asItem();
        return item == Items.AIR ? null : item;
    }

    /** May the builder put a block here for this player? */
    boolean mayBuild(ServerPlayer player, ServerLevel level, BlockPos at) {
        return !refused.contains(at.asLong()) && player.mayBuild() && level.isInWorldBounds(at)
                && level.getWorldBorder().isWithinBounds(at) && player.mayInteract(level, at);
    }

    /** The blocks still to place, bottom first, that this builder may place. */
    List<Ghost.Placed> todo(Ghost g, ServerPlayer player, ServerLevel level) {
        Capture.Reader world = Ghosts.reader(level);
        BlockPos.MutableBlockPos at = new BlockPos.MutableBlockPos();
        return g.placed().stream().filter(p -> {
            at.set(p.x(), p.y(), p.z());
            if (!level.isLoaded(at) || item(p) == null) return false;
            if (Ghost.matches(p.state(), world.at(p.x(), p.y(), p.z()))) return false;
            BlockState have = level.getBlockState(at);
            return (have.isAir() || have.canBeReplaced()) && mayBuild(player, level, at);
        }).toList();
    }

    /** What the storage holds, by item id. */
    static Map<String, Integer> held(IItemHandler h) {
        Map<String, Integer> out = new HashMap<>();
        for (int i = 0; i < h.getSlots(); i++) {
            ItemStack s = h.getStackInSlot(i);
            if (!s.isEmpty()) out.merge(BuiltInRegistries.ITEM.getKey(s.getItem()).toString(), s.getCount(), Integer::sum);
        }
        return out;
    }

    /** What it still lacks for the blocks to place, by item id. */
    Map<String, Integer> missing(List<Ghost.Placed> todo, IItemHandler h) {
        return Ghost.missing(todo, held(h), p -> {
            Item item = item(p);
            return item == null ? null : BuiltInRegistries.ITEM.getKey(item).toString();
        });
    }

    /** "12 × Stone, 3 × Furnace", at most five kinds, for a message. */
    static MutableComponent list(Map<String, Integer> missing) {
        MutableComponent out = Component.empty();
        int n = 0;
        for (Map.Entry<String, Integer> e : new LinkedHashMap<>(missing).entrySet()) {
            if (n == 5) {
                out.append(Component.literal(", …"));
                break;
            }
            if (n++ > 0) out.append(Component.literal(", "));
            Item item = BuiltInRegistries.ITEM.get(net.minecraft.resources.ResourceLocation.parse(e.getKey()));
            out.append(Component.literal(e.getValue() + " × ")).append(new ItemStack(item).getHoverName());
        }
        return out;
    }

    /** Takes {@code n} of an item out of the storage, all or none; false when it has fewer. */
    static boolean take(IItemHandler h, Item item, int n) {
        if (n <= 0) return true;
        int have = 0;
        for (int i = 0; i < h.getSlots() && have < n; i++) {
            ItemStack s = h.getStackInSlot(i);
            if (s.is(item)) have += h.extractItem(i, n - have, true).getCount();
        }
        if (have < n) return false;
        int left = n;
        for (int i = 0; i < h.getSlots() && left > 0; i++)
            if (h.getStackInSlot(i).is(item)) left -= h.extractItem(i, left, false).getCount();
        return true;
    }

    /** What one step of building did. */
    enum Step { PLACED, LACKING, DONE }

    /** Places the next block: takes it from the storage, puts it, lets claim mods refuse it. */
    Step placeNext(Ghost g, ServerPlayer player, ServerLevel level, IItemHandler h) {
        for (Ghost.Placed p : todo(g, player, level)) {
            Item item = item(p);
            BlockState state = state(p.state());
            int cost = Ghost.cost(p.state());
            if (!take(h, item, cost)) return Step.LACKING;
            BlockPos at = new BlockPos(p.x(), p.y(), p.z());
            BlockSnapshot before = BlockSnapshot.create(level.dimension(), level, at);
            level.setBlock(at, state, 3);
            if (EventHooks.onBlockPlace(player, before, Direction.UP)) {
                // A claim or another mod said no: put things back, and do not try that spot again.
                before.restore(3);
                if (cost > 0)
                    net.neoforged.neoforge.items.ItemHandlerHelper.insertItemStacked(h, new ItemStack(item, cost), false);
                refused.add(at.asLong());
                continue;
            }
            SoundType sound = state.getSoundType(level, at, player);
            level.playSound(null, at, sound.getPlaceSound(), SoundSource.BLOCKS, (sound.getVolume() + 1f) / 4f,
                    sound.getPitch() * 0.9f);
            level.sendParticles(ParticleTypes.END_ROD, at.getX() + 0.5, at.getY() + 0.5, at.getZ() + 0.5, 4,
                    0.3, 0.3, 0.3, 0.01);
            placed++;
            return Step.PLACED;
        }
        return Step.DONE;
    }
}
