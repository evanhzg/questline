package questline.link;

import com.mojang.brigadier.CommandDispatcher;
import com.mojang.brigadier.arguments.StringArgumentType;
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
 * {@code /ql}: link, next, done, skip, ask, where, help. Every player may use it; it acts for the
 * player who types it, never for another one.
 */
final class QlCommand {
    private static final String[] HELP = {"link", "next", "done", "skip", "ask", "where"};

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
                                .executes(c -> where(link, player(c), ItemArgument.getItem(c, "item").getItem())))));
    }

    private static ServerPlayer player(CommandContext<CommandSourceStack> c) throws CommandSyntaxException {
        return c.getSource().getPlayerOrException();
    }

    private static int help(LinkServer link, CommandContext<CommandSourceStack> c) throws CommandSyntaxException {
        ServerPlayer p = player(c);
        link.say(p, "help.title");
        for (String h : HELP) link.say(p, "help." + h);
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
