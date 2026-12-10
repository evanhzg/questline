package questline.link;

import com.mojang.brigadier.CommandDispatcher;
import com.mojang.brigadier.arguments.StringArgumentType;
import com.mojang.brigadier.builder.LiteralArgumentBuilder;
import com.mojang.brigadier.context.CommandContext;
import com.mojang.brigadier.exceptions.CommandSyntaxException;
import net.minecraft.commands.CommandBuildContext;
import net.minecraft.commands.CommandSourceStack;
import net.minecraft.commands.Commands;
import net.minecraft.commands.arguments.item.ItemArgument;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.server.level.ServerPlayer;
import net.minecraft.world.item.Item;
import net.minecraft.world.item.ItemStack;

/**
 * {@code /ql}: link, next, done, skip, ask, where, sync, share, help. Every player may use it; it acts
 * for the player who types it, never for another one. {@code /ql export} and
 * {@code /ql capture} are for operators.
 */
final class QlCommand {
    private static final String[] HELP = {"link", "next", "done", "skip", "ask", "where", "sync", "share"};

    private QlCommand() {}

    static void register(CommandDispatcher<CommandSourceStack> d, CommandBuildContext ctx, LinkServer link) {
        d.register(Commands.literal("ql")
                .executes(c -> help(link, c))
                .then(Commands.literal("help").executes(c -> help(link, c)))
                .then(Commands.literal("link")
                        .then(Commands.argument("code", StringArgumentType.word())
                                .executes(c -> link.link(player(c), StringArgumentType.getString(c, "code")))))
                .then(Commands.literal("next").executes(c -> link.next(player(c))))
                .then(Commands.literal("done").executes(c -> link.mark(player(c), "done")))
                .then(Commands.literal("skip").executes(c -> link.mark(player(c), "skip")))
                .then(Commands.literal("ask")
                        .then(Commands.argument("question", StringArgumentType.greedyString())
                                .executes(c -> link.ask(player(c), StringArgumentType.getString(c, "question")))))
                .then(Commands.literal("where")
                        .executes(c -> whereHeld(link, player(c)))
                        .then(Commands.argument("item", ItemArgument.item(ctx))
                                .executes(c -> where(link, player(c), ItemArgument.getItem(c, "item").getItem()))))
                .then(Commands.literal("sync").executes(c -> link.syncNow(player(c))))
                .then(share(link))
                // The server's recipes for Questline's builds library: operators only.
                .then(Commands.literal("export")
                        .requires(s -> s.hasPermission(2))
                        .executes(c -> link.exportNow(c.getSource())))
                // A build in 3D for the library (5.11): operators only.
                .then(Commands.literal("capture")
                        .requires(s -> s.hasPermission(2))
                        .then(Commands.literal("pos1").executes(c -> link.captureCorner(player(c), 1)))
                        .then(Commands.literal("pos2").executes(c -> link.captureCorner(player(c), 2)))
                        .then(Commands.argument("build", StringArgumentType.word())
                                .executes(c -> link.capture(player(c), StringArgumentType.getString(c, "build"))))));
    }

    /** {@code /ql share}, and {@code /ql share <kind> on|off} for each kind. */
    private static LiteralArgumentBuilder<CommandSourceStack> share(LinkServer link) {
        LiteralArgumentBuilder<CommandSourceStack> b = Commands.literal("share")
                .executes(c -> link.shareList(player(c)));
        for (String kind : Situation.KINDS) {
            b.then(Commands.literal(kind)
                    .then(Commands.literal("on").executes(c -> link.shareSet(player(c), kind, true)))
                    .then(Commands.literal("off").executes(c -> link.shareSet(player(c), kind, false))));
        }
        return b;
    }

    private static ServerPlayer player(CommandContext<CommandSourceStack> c) throws CommandSyntaxException {
        return c.getSource().getPlayerOrException();
    }

    private static int help(LinkServer link, CommandContext<CommandSourceStack> c) throws CommandSyntaxException {
        ServerPlayer p = player(c);
        link.say(p, "help.title");
        for (String h : HELP) link.say(p, "help." + h);
        if (c.getSource().hasPermission(2)) {
            link.say(p, "help.export");
            link.say(p, "help.capture");
        }
        return 1;
    }

    private static int whereHeld(LinkServer link, ServerPlayer p) {
        ItemStack held = p.getMainHandItem();
        if (held.isEmpty()) {
            link.say(p, "where.no_item");
            return 0;
        }
        return where(link, p, held.getItem());
    }

    private static int where(LinkServer link, ServerPlayer p, Item item) {
        String id = BuiltInRegistries.ITEM.getKey(item).toString();
        return link.where(p, id, new ItemStack(item).getHoverName());
    }
}
