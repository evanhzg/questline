package questline.link;

import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.nbt.CompoundTag;
import net.minecraft.nbt.ListTag;
import net.minecraft.nbt.Tag;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.Container;
import net.minecraft.world.item.ItemStack;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Reads a player's situation on the server thread (5.9), through the game's own API: the player's
 * inventory, armour, offhand and ender chest, the dimension and chunk they are in, and the recipes in
 * their recipe book. The Pokédex comes from {@link CobblemonBridge}. Only the kinds asked are read.
 */
final class SituationReader {
    private SituationReader() {}

    static Situation.Snapshot read(ServerPlayer p, boolean inventory, boolean dimension, boolean pokedex,
                                   boolean recipes) {
        return new Situation.Snapshot(
                inventory ? inventory(p) : null,
                dimension ? place(p) : null,
                pokedex ? CobblemonBridge.pokedex(p) : null,
                recipes ? recipes(p) : null);
    }

    static Map<String, Integer> inventory(ServerPlayer p) {
        Map<String, Integer> out = new HashMap<>();
        // The inventory's slots cover the main inventory, the armour and the offhand.
        add(out, p.getInventory());
        add(out, p.getEnderChestInventory());
        return out;
    }

    private static void add(Map<String, Integer> out, Container c) {
        for (int i = 0; i < c.getContainerSize(); i++) {
            ItemStack s = c.getItem(i);
            if (s.isEmpty()) continue;
            out.merge(BuiltInRegistries.ITEM.getKey(s.getItem()).toString(), s.getCount(), Integer::sum);
        }
    }

    static Situation.Place place(ServerPlayer p) {
        return new Situation.Place(p.level().dimension().location().toString(), p.chunkPosition().x,
                p.chunkPosition().z);
    }

    static List<String> recipes(ServerPlayer p) {
        CompoundTag nbt = p.getRecipeBook().toNbt();
        ListTag list = nbt.getList("recipes", Tag.TAG_STRING);
        List<String> out = new ArrayList<>(list.size());
        for (int i = 0; i < list.size(); i++) out.add(list.getString(i));
        return out;
    }
}
