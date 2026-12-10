package questline.link;

import com.mojang.logging.LogUtils;
import net.minecraft.core.Holder;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.server.MinecraftServer;
import net.minecraft.world.item.Item;
import net.minecraft.world.item.ItemStack;
import net.minecraft.world.item.crafting.Ingredient;
import net.minecraft.world.item.crafting.Recipe;
import net.minecraft.world.item.crafting.RecipeHolder;
import org.slf4j.Logger;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/**
 * Reads the server's recipes and item tags on the server thread (5.9), from the recipe manager and the
 * item registry as they stand after the pack's data packs and scripts loaded. A recipe whose result or
 * inputs cannot be read is left out, not the export.
 */
final class RecipeReader {
    private static final Logger LOG = LogUtils.getLogger();

    private RecipeReader() {}

    record Read(List<RecipeExport.Recipe> recipes, List<RecipeExport.Tag> tags, int skipped) {}

    static Read read(MinecraftServer server) {
        List<RecipeExport.Recipe> recipes = new ArrayList<>();
        int skipped = 0;
        for (RecipeHolder<?> h : server.getRecipeManager().getRecipes()) {
            try {
                RecipeExport.Recipe r = recipe(server, h);
                if (r != null) recipes.add(r);
            } catch (RuntimeException e) {
                skipped++;
            }
        }
        List<RecipeExport.Tag> tags = new ArrayList<>();
        BuiltInRegistries.ITEM.getTags().forEach(pair -> tags.add(new RecipeExport.Tag(
                pair.getFirst().location().toString(),
                pair.getSecond().stream().map(RecipeReader::key).distinct().toList())));
        if (skipped > 0) LOG.info("Questline Link: {} recipes could not be read and are left out", skipped);
        return new Read(recipes, tags, skipped);
    }

    private static RecipeExport.Recipe recipe(MinecraftServer server, RecipeHolder<?> h) {
        Recipe<?> r = h.value();
        ItemStack out = r.getResultItem(server.registryAccess());
        if (out == null || out.isEmpty()) return null;
        ResourceLocation type = BuiltInRegistries.RECIPE_SERIALIZER.getKey(r.getSerializer());
        if (type == null) type = BuiltInRegistries.RECIPE_TYPE.getKey(r.getType());
        if (type == null) return null;
        List<RecipeExport.Input> inputs = new ArrayList<>();
        for (Ingredient ing : r.getIngredients()) {
            if (ing.isEmpty()) continue;
            List<String> items = Arrays.stream(ing.getItems())
                    .map(s -> key(s.getItem())).distinct().limit(RecipeExport.ITEMS_PER_INPUT).toList();
            String tag = null;
            if (!ing.isCustom() && ing.getValues().length == 1
                    && ing.getValues()[0] instanceof Ingredient.TagValue tv)
                tag = tv.tag().location().toString();
            inputs.add(new RecipeExport.Input(items, tag, 1));
        }
        return new RecipeExport.Recipe(h.id().toString(), type.toString(), key(out.getItem()), out.getCount(),
                inputs);
    }

    private static String key(Item item) {
        return BuiltInRegistries.ITEM.getKey(item).toString();
    }

    private static String key(Holder<Item> h) {
        return key(h.value());
    }
}
