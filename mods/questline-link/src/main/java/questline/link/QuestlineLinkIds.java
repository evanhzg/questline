package questline.link;

/** Names shared by the server and client halves. Pure Java. */
public final class QuestlineLinkIds {
    public static final String MOD_ID = "questline_link";

    private QuestlineLinkIds() {}

    /** A command message key: {@code commands.questline_link.<name>}. */
    public static String cmd(String name) {
        return "commands." + MOD_ID + "." + name;
    }

    /** A HUD text key: {@code hud.questline_link.<name>}. */
    public static String hud(String name) {
        return "hud." + MOD_ID + "." + name;
    }
}
