import Link from "next/link";
import { AtmonsBookView } from "@/components/AtmonsBook";
import { itemNames } from "@questline/minecraft/builds-store";
import { PageHead } from "@/components/PageHead";
import { SituationCard } from "@/components/SituationCard";
import { situationViews } from "@/lib/situation";
import { Shell } from "@/components/Shell";
import { atmonsBook, atmonsChapter, atmonsDone } from "@/lib/atmons";
import { translationStatus } from "@/lib/atmons-text";
import { currentGamePack, questRoute } from "@/lib/atmons-route";
import { db } from "@/lib/db";
import { loadPrefs } from "@/lib/prefs";
import { signedIn } from "@/lib/page";

export const dynamic = "force-dynamic";

export default async function Atmons({
  searchParams,
}: {
  searchParams: Promise<{ chapter?: string }>;
}) {
  const { accountId, socketToken } = await signedIn();
  const lang = (await loadPrefs(db(), accountId)).prefs.language;
  const book = await atmonsBook(db(), undefined, lang);
  const { chapter: wanted } = await searchParams;
  const pack = book && !wanted ? await currentGamePack(db()) : null;
  const [done, chapter, route, translation, situation] = book
    ? await Promise.all([
        atmonsDone(db(), accountId, book.pack.id),
        wanted ? atmonsChapter(db(), book, wanted, lang) : null,
        pack ? questRoute(db(), accountId, pack, { limit: 6 }) : null,
        // The French translation's progress, on the chapter list (5.5.1).
        pack ? translationStatus(db(), accountId, pack.id, "fr") : null,
        // What Questline Link last reported about your players (5.9), on the chapter list.
        pack ? situationViews(db(), accountId, (ids) => itemNames(db(), pack.id, ids)) : [],
      ])
    : [[], null, null, null, []];

  return (
    <Shell accountId={accountId} socketToken={socketToken}>
      <PageHead kicker="Module · All the Mons" title="Quest" accent="book">
        {book && (
          <Link className="btn ghost" href="/atmons/walkthrough">
            Walkthrough
          </Link>
        )}
      </PageHead>
      {situation.length > 0 && <SituationCard views={situation} now={Date.now()} />}
      {book ? (
        <AtmonsBookView
          // A new chapter or pack starts from what the server read.
          key={`${book.pack.id}:${chapter?.chapter.id ?? ""}`}
          book={book}
          chapter={chapter}
          route={route}
          translation={translation}
          missing={!!wanted && !chapter}
          initialDone={done}
          socketToken={socketToken}
        />
      ) : (
        <p className="summary">
          The All the Mons quest book is not loaded on this server yet. It is imported from the
          pack&apos;s files (deploy/README.md, &quot;Minecraft quest book&quot;).
        </p>
      )}
    </Shell>
  );
}
