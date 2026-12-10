package questline.link;

import dev.architectury.event.EventResult;
import dev.ftb.mods.ftbquests.events.ObjectCompletedEvent;
import dev.ftb.mods.ftbquests.quest.Quest;
import dev.ftb.mods.ftbquests.quest.QuestObjectBase;
import dev.ftb.mods.ftbquests.quest.ServerQuestFile;
import dev.ftb.mods.ftbquests.quest.TeamData;
import net.minecraft.server.level.ServerPlayer;

import java.util.ArrayList;
import java.util.List;
import java.util.Optional;

/**
 * FTB Quests, through its own events and API only. Loaded only when FTB Quests is installed.
 *
 * <p>FTB Quests fires its events on the client too, and fires them again when a team's progress is
 * recalculated: only the server's quest file is listened to, every event is keyed by quest id and
 * team, and Questline only ever marks a quest done once, so a repeat changes nothing.
 */
final class FtbQuestsBridge implements QuestSource {
    private FtbQuestsBridge() {}

    static QuestSource install(LinkServer link) {
        FtbQuestsBridge bridge = new FtbQuestsBridge();
        ObjectCompletedEvent.QUEST.register(e -> {
            TeamData data = e.getData();
            if (data.getFile().isServerSide()) {
                link.questCompleted(data.getTeamId().toString(), e.getQuest().getCodeString(),
                        e.getOnlineMembers());
            }
            return EventResult.pass();
        });
        // A task done moves the quest's percentage on the HUD; no call to Questline for that.
        ObjectCompletedEvent.TASK.register(e -> {
            if (e.getData().getFile().isServerSide()) link.taskCompleted(e.getOnlineMembers());
            return EventResult.pass();
        });
        return bridge;
    }

    private static ServerQuestFile file() {
        return ServerQuestFile.INSTANCE;
    }

    @Override
    public TeamDone teamDone(ServerPlayer player) {
        ServerQuestFile f = file();
        if (f == null) return null;
        Optional<TeamData> data = f.getTeamData(player);
        if (data.isEmpty()) return null;
        TeamData d = data.get();
        List<String> done = new ArrayList<>();
        f.forAllQuests(q -> {
            if (d.isCompleted(q)) done.add(q.getCodeString());
        });
        return new TeamDone(d.getTeamId().toString(), done);
    }

    @Override
    public int questPercent(ServerPlayer player, String questId) {
        ServerQuestFile f = file();
        if (f == null || questId == null || questId.isEmpty()) return -1;
        Quest q;
        try {
            q = f.getQuest(QuestObjectBase.parseCodeString(questId));
        } catch (RuntimeException badId) {
            return -1;
        }
        if (q == null) return -1;
        return f.getTeamData(player).map(d -> d.getRelativeProgress(q)).orElse(-1);
    }
}
