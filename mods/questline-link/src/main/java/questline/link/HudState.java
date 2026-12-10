package questline.link;

/**
 * The HUD's data on the client: the last payload from the server, and whether the player shows the
 * HUD. Set by the payload handler, read by the client's GUI layer. No client class here, so the
 * common payload registration may point at it on a dedicated server too.
 */
public final class HudState {
    private static volatile HudPayload last;
    private static volatile boolean visible = true;

    private HudState() {}

    public static void accept(HudPayload p) {
        last = p;
    }

    public static HudPayload last() {
        return last;
    }

    public static boolean visible() {
        return visible;
    }

    /** Flips the HUD; returns whether it is now shown. */
    public static boolean toggle() {
        visible = !visible;
        return visible;
    }

    /** On leaving a server: the next one sends its own. */
    public static void clear() {
        last = null;
    }
}
