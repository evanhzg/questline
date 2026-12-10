package questline.link;

import net.neoforged.neoforge.common.ModConfigSpec;

/**
 * {@code config/questline_link-common.toml}. A COMMON config on purpose: SERVER configs are sent to
 * every player who joins, and this one holds the server's token. Keep the file private.
 */
public final class LinkConfig {
    public static final ModConfigSpec SPEC;
    public static final ModConfigSpec.ConfigValue<String> URL;
    public static final ModConfigSpec.ConfigValue<String> TOKEN;
    public static final ModConfigSpec.BooleanValue ADVANCEMENTS;

    static {
        ModConfigSpec.Builder b = new ModConfigSpec.Builder();
        URL = b.comment("Questline's address, for example https://questline.example.org. Empty: the mod stays quiet.")
                .define("url", "");
        TOKEN = b.comment("A Minecraft server token from Questline (Settings > Devices and tokens).",
                        "It is a secret: never share this file or put it in a modpack.")
                .define("token", "");
        ADVANCEMENTS = b.comment("Send the advancements linked players earn to Questline.")
                .define("sendAdvancements", true);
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

    private static String read(ModConfigSpec.ConfigValue<String> v) {
        try {
            String s = v.get();
            return s == null ? "" : s.trim();
        } catch (IllegalStateException notLoaded) {
            return "";
        }
    }
}
