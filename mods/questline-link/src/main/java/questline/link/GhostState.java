package questline.link;

/**
 * The ghost on the client (5.15): the last payload from the server, and how much of it the client
 * last saw built. Set by the payload handler, read by the client half's renderer and HUD. No client
 * class here, so the common payload registration may point at it on a dedicated server too.
 */
public final class GhostState {
    private static volatile GhostPayload last;
    private static volatile int built;

    private GhostState() {}

    public static void accept(GhostPayload p) {
        last = p.none() ? null : p;
        built = 0;
    }

    /** The ghost to draw, or null. */
    public static GhostPayload last() {
        return last;
    }

    public static int built() {
        return built;
    }

    public static void built(int n) {
        built = n;
    }

    public static void clear() {
        last = null;
        built = 0;
    }
}
