package questline.link;

import com.mojang.logging.LogUtils;
import net.minecraft.resources.ResourceLocation;
import net.minecraft.server.level.ServerPlayer;
import net.neoforged.fml.ModList;
import org.slf4j.Logger;

import java.lang.reflect.Method;
import java.util.HashMap;
import java.util.Map;

/**
 * A player's Pokédex (5.9), from Cobblemon's public API when Cobblemon is installed:
 * {@code Cobblemon.INSTANCE.getPlayerDataManager().getPokedexData(player)}, each species' knowledge
 * (encountered or caught). Called by reflection so the mod builds and runs without Cobblemon; if its API
 * changes, the Pokédex is simply not sent and the rest works.
 */
final class CobblemonBridge {
    private static final Logger LOG = LogUtils.getLogger();
    private static volatile Boolean available;
    private static Object manager;
    private static Method dexOf, records, knowledge;

    private CobblemonBridge() {}

    static boolean installed() {
        return ModList.get() != null && ModList.get().isLoaded("cobblemon");
    }

    private static synchronized boolean ready() {
        if (available != null) return available;
        available = false;
        if (!installed()) return false;
        try {
            Class<?> cobblemon = Class.forName("com.cobblemon.mod.common.Cobblemon");
            Object instance = cobblemon.getField("INSTANCE").get(null);
            manager = cobblemon.getMethod("getPlayerDataManager").invoke(instance);
            for (Method m : manager.getClass().getMethods())
                if (m.getName().equals("getPokedexData") && m.getParameterCount() == 1
                        && m.getParameterTypes()[0].isAssignableFrom(ServerPlayer.class))
                    dexOf = m;
            if (dexOf == null) throw new NoSuchMethodException("getPokedexData(ServerPlayer)");
            records = dexOf.getReturnType().getMethod("getSpeciesRecords");
            knowledge = dexOf.getReturnType().getMethod("getKnowledgeForSpecies", ResourceLocation.class);
            available = true;
        } catch (ReflectiveOperationException | RuntimeException | LinkageError e) {
            LOG.warn("Questline Link: Cobblemon's Pokédex could not be read, so it is not sent ({})", e.toString());
        }
        return available;
    }

    /** Species id to "seen" or "caught"; null when Cobblemon is not installed or not readable. */
    static Map<String, String> pokedex(ServerPlayer p) {
        if (!ready()) return null;
        try {
            Object dex = dexOf.invoke(manager, p);
            Map<?, ?> all = (Map<?, ?>) records.invoke(dex);
            Map<String, String> out = new HashMap<>();
            for (Object species : all.keySet()) {
                if (!(species instanceof ResourceLocation id)) continue;
                Object k = knowledge.invoke(dex, id);
                String state = k instanceof Enum<?> e ? e.name() : String.valueOf(k);
                if ("CAUGHT".equals(state)) out.put(id.toString(), "caught");
                else if ("ENCOUNTERED".equals(state)) out.put(id.toString(), "seen");
            }
            return out;
        } catch (ReflectiveOperationException | RuntimeException e) {
            LOG.warn("Questline Link: reading a Pokédex failed ({})", e.toString());
            return null;
        }
    }
}
