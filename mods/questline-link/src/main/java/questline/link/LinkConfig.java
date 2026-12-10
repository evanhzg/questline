package questline.link;

import net.neoforged.neoforge.common.ModConfigSpec;

/**
 * {@code <world>/serverconfig/questline_link-server.toml}. A SERVER config (the owner's choice). NeoForge
 * may sync server configs to joining clients, and this one holds the server's token: keep the server
 * private to people you trust, or rotate the token if it was ever shared.
 */
public final class LinkConfig {
    public static final ModConfigSpec SPEC;
    public static final ModConfigSpec.ConfigValue<String> URL;
    public static final ModConfigSpec.ConfigValue<String> TOKEN;
    public static final ModConfigSpec.BooleanValue ADVANCEMENTS;
    public static final ModConfigSpec.BooleanValue SHARE_INVENTORY;
    public static final ModConfigSpec.BooleanValue SHARE_DIMENSION;
    public static final ModConfigSpec.BooleanValue SHARE_POKEDEX;
    public static final ModConfigSpec.BooleanValue SHARE_RECIPES;
    public static final ModConfigSpec.BooleanValue EXPORT_RECIPES;

    static {
        ModConfigSpec.Builder b = new ModConfigSpec.Builder();
        URL = b.comment("Questline's address, for example https://questline.example.org. Empty: the mod stays quiet.")
                .define("url", "");
        TOKEN = b.comment("A Minecraft server token from Questline (Settings > Devices and tokens).",
                        "It is a secret: never share this file or put it in a modpack.")
                .define("token", "");
        ADVANCEMENTS = b.comment("Send the advancements linked players earn to Questline.")
                .define("sendAdvancements", true);
        b.comment("What is sent about each linked player (5.9): at login, every 5 minutes when it changed, at once",
                "on a dimension change, and on /ql sync. Each player can also turn a kind off with /ql share.");
        SHARE_INVENTORY = b.comment("Inventory, armour, offhand and ender chest: item and count.")
                .define("shareInventory", true);
        SHARE_DIMENSION = b.comment("The dimension and the chunk the player is in (not the exact position).")
                .define("shareDimension", true);
        SHARE_POKEDEX = b.comment("Cobblemon's Pokédex: the species seen and caught (when Cobblemon is installed).")
                .define("sharePokedex", true);
        SHARE_RECIPES = b.comment("The recipes in the player's recipe book.")
                .define("shareRecipes", true);
        EXPORT_RECIPES = b.comment("At start, send the server's recipes and item tags when they changed since the",
                        "last export (a new pack version). Operators can always send them with /ql export.")
                .define("exportRecipesOnChange", true);
        SPEC = b.build();
    }

    private LinkConfig() {}

    public static String url() {
        return read(URL);
    }

    public static String token() {
        return read(TOKEN);
    }

    public static boolean advancements() {
        try {
            return ADVANCEMENTS.get();
        } catch (IllegalStateException notLoaded) {
            return false;
        }
    }

    /** The server sends this kind of situation (5.9); a player may still turn it off. */
    public static boolean shares(String kind) {
        ModConfigSpec.BooleanValue v = switch (kind) {
            case Situation.INVENTORY -> SHARE_INVENTORY;
            case Situation.DIMENSION -> SHARE_DIMENSION;
            case Situation.POKEDEX -> SHARE_POKEDEX;
            case Situation.RECIPES -> SHARE_RECIPES;
            default -> null;
        };
        return v != null && flag(v);
    }

    public static boolean exportRecipes() {
        return flag(EXPORT_RECIPES);
    }

    private static boolean flag(ModConfigSpec.BooleanValue v) {
        try {
            return v.get();
        } catch (IllegalStateException notLoaded) {
            return false;
        }
    }

    private static String read(ModConfigSpec.ConfigValue<String> v) {
        try {
            String s = v.get();
            return s == null ? "" : s.trim();
        } catch (IllegalStateException notLoaded) {
            return "";
        }
    }
}
