"use client";

import { Check, ChevronDown, ChevronLeft, CircleAlert, Pencil, Plus } from "lucide-react";
import { memo, useEffect, useMemo, useRef, useState } from "react";
import { Button, cn, Select } from "@/components/ui";
import {
  formatTimestamp,
  type MatchStats,
  needsReview,
  type ScoredEvent,
  TEAM_IDS,
  type TeamId,
} from "@/lib/volleyball";
import { contactText, outcomeText, TeamMark, TeamSwatch } from "./contact-label";
import { plural } from "@/lib/format";
import { focusIfLost } from "./focus";
import { isUnsaved } from "./model/edits";
import {
  contactAt,
  groupByRally,
  isContactFilter,
  LEAD_IN_SECONDS,
  matchesFilter,
  MENU_KINDS,
  NO_FILTER,
  PLAY_KINDS,
  type PlayFilter,
  type PlayKind,
  type RallyGroup,
  rallyIndexAt,
} from "./model/plays";
import { usePlayerValue } from "./player/context";
import { useReport } from "./report-context";
import type { TeamViews } from "./types";

/** The rallies of the match, or the single contacts that pass the filter. */
export function PlaysView() {
  const { events, stats, filter, setFilter, canEdit, addEvent } = useReport();
  const contactMode = isContactFilter(filter);
  const contacts = useMemo(
    () => (contactMode ? events.filter((event) => matchesFilter(event, filter)) : []),
    [events, filter, contactMode],
  );
  const groups = useMemo(
    () =>
      groupByRally(events, stats.rallies).filter(
        ({ rally }) => filter.set === null || rally.set_number === filter.set,
      ),
    [events, stats.rallies, filter.set],
  );

  if (events.length === 0) {
    return (
      <div className="grid gap-3 py-10 text-center text-sm text-muted">
        <p>No contacts were found in this part of the video.</p>
        {canEdit && (
          <div>
            <Button variant="secondary" size="sm" onClick={addEvent}>
              <Plus aria-hidden="true" className="size-4" /> Add a contact
            </Button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-col lg:h-[min(40rem,calc(100dvh-2rem))]">
      {filter.only ? <OnlyThese label={filter.only.label} /> : <Filters />}
      <div className="flex min-h-11 items-center justify-between gap-2 text-sm text-muted lg:min-h-10">
        <p aria-live="polite">
          {contactMode ? plural(contacts.length, "play") : plural(groups.length, "rally", "rallies")}
          {(contactMode || filter.set !== null) && (
            <button
              type="button"
              onClick={() => {
                setFilter(NO_FILTER);
                focusIfLost("play-filters");
              }}
              className="ml-2 min-h-11 cursor-pointer font-medium text-accent underline-offset-4 hover:underline lg:min-h-8"
            >
              {filter.only ? "Show all plays" : "Clear"}
            </button>
          )}
        </p>
        {canEdit && (
          <Button variant="ghost" size="sm" className="-mr-3" onClick={addEvent}>
            <Plus aria-hidden="true" className="size-4" /> Add contact
          </Button>
        )}
      </div>
      {contactMode ? <ContactList contacts={contacts} /> : <RallyList groups={groups} />}
    </div>
  );
}

/** The heading over the plays behind one piece of advice. Takes the focus, because the button that led here is gone. */
function OnlyThese({ label }: { label: string }) {
  const { openAdvice } = useReport();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), [label]);
  return (
    <div className="grid justify-items-start gap-x-4 lg:min-h-10">
      <button
        type="button"
        onClick={openAdvice}
        className="-ml-1 flex min-h-11 cursor-pointer items-center gap-1 text-sm font-medium text-accent underline-offset-4 hover:underline lg:min-h-8"
      >
        <ChevronLeft aria-hidden="true" className="size-4" /> Back to advice
      </button>
      <h2 ref={heading} tabIndex={-1} data-film-keys="" className="text-base font-semibold focus:outline-none">
        {label}
      </h2>
    </div>
  );
}

// --- Filters -----------------------------------------------------------------------------------------------

export function PlayerSelect({
  value,
  onChange,
  label = "Player or team",
  className,
}: {
  value: { team: TeamId | null; player: string | null };
  onChange: (value: { team: TeamId | null; player: string | null }) => void;
  label?: string;
  className?: string;
}) {
  const { stats, teams, me } = useReport();
  return (
    <Select
      aria-label={label}
      className={className}
      value={value.team ? `${value.team}|${value.player ?? ""}` : ""}
      onChange={(event) => {
        const [team, player] = event.target.value.split("|");
        onChange({ team: (team as TeamId) || null, player: player || null });
      }}
    >
      <option value="">Everyone</option>
      {TEAM_IDS.map((team) => (
        <optgroup key={team} label={teams[team].name}>
          <option value={`${team}|`}>All {teams[team].code}</option>
          {playersInJerseyOrder(stats, team).map((line) => (
            <option key={line.key} value={`${team}|${line.key}`}>
              {me?.team === team && me.key === line.key ? `You, ${line.player}` : line.player}
            </option>
          ))}
        </optgroup>
      ))}
    </Select>
  );
}

function playersInJerseyOrder(stats: MatchStats, team: TeamId) {
  return stats.players
    .filter((line) => line.team === team)
    .sort((a, b) => a.player.localeCompare(b.player, "en", { numeric: true }));
}

function Filters() {
  const { events, stats, filter, setFilter } = useReport();
  const toCheck = useMemo(() => events.filter(needsReview).length, [events]);
  const change = (patch: Partial<PlayFilter>) => setFilter({ ...filter, ...patch });
  const manySets = stats.sets.length > 1;
  const inMenu = MENU_KINDS.some((group) => group.kinds.includes(filter.kind)) || filter.kind === "all";

  return (
    <div id="play-filters" role="group" aria-label="Filters" tabIndex={-1} className="grid grid-cols-1 gap-2 focus:outline-none">
      <div
        className={cn(
          "grid gap-2 *:min-w-0",
          manySets ? "grid-cols-[6.25rem_minmax(0,1fr)_6.75rem] sm:grid-cols-3" : "grid-cols-2",
        )}
      >
        {manySets && (
          <Select
            aria-label="Set"
            value={filter.set ?? ""}
            onChange={(event) => change({ set: Number(event.target.value) || null })}
          >
            <option value="">All sets</option>
            {stats.sets.map((set) => (
              <option key={set.set_number} value={set.set_number}>
                Set {set.set_number}
              </option>
            ))}
          </Select>
        )}
        <PlayerSelect value={filter} onChange={change} />
        <Select
          aria-label="Kind of play"
          value={filter.kind}
          onChange={(event) => change({ kind: event.target.value as PlayKind })}
        >
          <option value="all">{PLAY_KINDS.all}</option>
          {!inMenu && <option value={filter.kind}>{PLAY_KINDS[filter.kind]}</option>}
          {MENU_KINDS.map((group) => (
            <optgroup key={group.label} label={group.label}>
              {group.kinds.map((kind) => (
                <option key={kind} value={kind}>
                  {PLAY_KINDS[kind]}
                </option>
              ))}
            </optgroup>
          ))}
        </Select>
      </div>
      {(toCheck > 0 || filter.review) && (
        <button
          type="button"
          aria-pressed={filter.review}
          onClick={() => change({ review: !filter.review })}
          className={cn(
            "flex min-h-11 cursor-pointer items-center gap-2 rounded-md px-3 text-left text-sm lg:min-h-10",
            filter.review ? "bg-warning text-white" : "bg-warning-soft text-warning",
          )}
        >
          <CircleAlert aria-hidden="true" className="size-4 shrink-0" />
          <span className="flex-1 font-medium">
            {toCheck > 0 ? `${plural(toCheck, "uncertain contact")} to check` : "All checked"}
          </span>
          <span className="underline underline-offset-4">{filter.review ? "Show all" : "Review"}</span>
        </button>
      )}
    </div>
  );
}

// --- Lists -------------------------------------------------------------------------------------------------

const LIST = "relative min-h-0 lg:flex-1 lg:overflow-y-auto lg:overscroll-contain border-t border-line";
// Rows off screen are skipped by the browser, which keeps a five-set match quick.
const ROW = "border-b border-line [content-visibility:auto] [contain-intrinsic-size:auto_3.25rem]";

/** Keeps the current row in view inside the list, without moving the page. */
function useFollow(activeKey: string | null) {
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    const box = list.current;
    if (!box || !activeKey || box.scrollHeight <= box.clientHeight + 1) return;
    const row = box.querySelector<HTMLElement>(`[data-key="${CSS.escape(activeKey)}"]`);
    if (!row) return;
    const top = row.offsetTop - box.scrollTop;
    if (top >= 0 && top + row.offsetHeight <= box.clientHeight) return;
    box.scrollTo({ top: Math.max(0, row.offsetTop - 48), behavior: "smooth" });
  }, [activeKey]);
  return list;
}

function RallyList({ groups }: { groups: RallyGroup[] }) {
  const { stats, teams, watch } = useReport();
  const activeIndex = usePlayerValue((state) => rallyIndexAt(stats.rallies, state.time));
  const active = stats.rallies[activeIndex];
  const activeKey = active ? `${active.set_number}:${active.rally_number}` : null;
  // The rally on screen is open. Opening or closing one by hand holds until the next rally starts.
  const [manual, setManual] = useState<{ key: string | null; during: string | null } | null>(null);
  const openKey = manual && manual.during === activeKey ? manual.key : activeKey;
  const list = useFollow(activeKey);

  return (
    <ul ref={list} className={LIST}>
      {groups.map((group, index) => (
        <RallyRow
          key={group.key}
          group={group}
          teams={teams}
          heading={
            stats.sets.length > 1 && groups[index - 1]?.rally.set_number !== group.rally.set_number
              ? `Set ${group.rally.set_number}`
              : null
          }
          active={group.key === activeKey}
          open={group.key === openKey}
          onToggle={(open) => setManual({ key: open ? group.key : null, during: activeKey })}
          onWatch={() => {
            setManual(null);
            watch(group.rally.start_t);
          }}
        />
      ))}
    </ul>
  );
}

interface RallyRowProps {
  group: RallyGroup;
  teams: TeamViews;
  heading: string | null;
  active: boolean;
  open: boolean;
  onToggle: (open: boolean) => void;
  onWatch: () => void;
}

const RallyRow = memo(
  function RallyRow({ group, teams, heading, active, open, onToggle, onWatch }: RallyRowProps) {
    const { canWatch } = useReport();
    const { rally, events } = group;
    const terminal = events.find((event) => event.id === rally.terminal_event_id);
    const winner = rally.point_winner;
    return (
      <li data-key={group.key} className={cn(ROW, open && "[content-visibility:visible]")}>
        {heading && <h2 className="bg-sunken px-2 py-1.5 text-sm font-semibold">{heading}</h2>}
        <div className={cn("flex items-center", active && "bg-accent-soft")}>
          <button
            type="button"
            aria-current={active || undefined}
            onClick={canWatch ? onWatch : () => onToggle(!open)}
            className="flex min-h-13 min-w-0 flex-1 cursor-pointer items-center gap-2.5 px-2 text-left text-sm hover:bg-sunken"
          >
            {winner ? <TeamSwatch team={winner} /> : <span aria-hidden="true" className="h-0.5 w-2.5 bg-control" />}
            <span className="tnum w-12 shrink-0 font-semibold">
              {rally.score_team_a}–{rally.score_team_b}
            </span>
            <span className="min-w-0 flex-1 truncate">
              <span className="sr-only">
                Rally {rally.rally_number}, {winner ? `point ${teams[winner].name}. ` : "no point found. "}
              </span>
              {winner && terminal ? (
                <>
                  <span className="font-medium">{terminal.player ?? teams[terminal.team].code}</span>{" "}
                  {outcomeText(terminal)}
                </>
              ) : (
                <span className="text-muted">Point not clear</span>
              )}
            </span>
            {events.some(needsReview) && (
              <span title="Has uncertain contacts" className="text-warning">
                <CircleAlert aria-hidden="true" className="size-4" />
                <span className="sr-only">Has uncertain contacts</span>
              </span>
            )}
            <span className="tnum text-muted">{formatTimestamp(rally.start_t)}</span>
          </button>
          <button
            type="button"
            aria-expanded={open}
            aria-label={`${open ? "Hide" : "Show"} contacts in rally ${rally.rally_number}`}
            onClick={() => onToggle(!open)}
            className="grid size-11 shrink-0 cursor-pointer place-items-center text-muted hover:text-ink"
          >
            <ChevronDown aria-hidden="true" className={cn("size-4 transition-transform", open && "rotate-180")} />
          </button>
        </div>
        {open && <RallyContacts events={events} />}
      </li>
    );
  },
  (before, after) =>
    before.group === after.group &&
    before.teams === after.teams &&
    before.heading === after.heading &&
    before.active === after.active &&
    before.open === after.open,
);

function RallyContacts({ events }: { events: ScoredEvent[] }) {
  const activeId = usePlayerValue((state) => contactAt(events, state.time)?.id ?? null);
  return (
    <ul className="ml-3 border-l border-line pb-2 pl-1">
      {events.map((event) => (
        <li key={event.id}>
          <ContactRow event={event} active={event.id === activeId} />
        </li>
      ))}
    </ul>
  );
}

function ContactList({ contacts }: { contacts: ScoredEvent[] }) {
  const { filter } = useReport();
  const activeId = usePlayerValue((state) => {
    // Only a contact that is on screen now, not the last match of a narrow filter from minutes ago.
    const event = contactAt(contacts, state.time + LEAD_IN_SECONDS);
    return event && state.time - event.t < 3 ? event.id : null;
  });
  const list = useFollow(activeId);

  if (contacts.length === 0) {
    return (
      <p className="border-t border-line py-10 text-center text-sm text-muted">
        {filter.review ? "Nothing left to check here." : "No plays match."}
      </p>
    );
  }
  return (
    <ul ref={list} className={LIST}>
      {contacts.map((event) => (
        <li key={event.id} data-key={event.id} className={ROW}>
          <ContactRow event={event} active={event.id === activeId} context review={filter.review} />
        </li>
      ))}
    </ul>
  );
}

interface ContactRowProps {
  event: ScoredEvent;
  active: boolean;
  /** Says which rally it belongs to, for lists that mix rallies. */
  context?: boolean;
  review?: boolean;
}

const ContactRow = memo(function ContactRow({ event, active, context, review }: ContactRowProps) {
  const { teams, stats, canEdit, canWatch, watch, editEvent, confirmEvent } = useReport();
  const uncertain = needsReview(event);
  const unsaved = isUnsaved(event.id);
  const body = (
    <>
      <span className="tnum w-11 shrink-0 text-muted">{formatTimestamp(event.t)}</span>
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="flex flex-wrap items-center gap-x-2">
          <TeamMark team={event.team} teams={teams} />
          {event.player && <span className="font-medium">{event.player}</span>}
          <span>{contactText(event)}</span>
          {event.point_winner && (
            <span className="tnum font-semibold">
              {event.score_team_a}–{event.score_team_b}
              <span className="sr-only"> after this point</span>
            </span>
          )}
        </span>
        {event.description && <span className="text-muted">{event.description}</span>}
        {(uncertain || context || event.edited_at) && (
          <span className="flex flex-wrap items-center gap-x-3 text-xs text-muted">
            {uncertain && (
              <span className="flex items-center gap-1 font-medium text-warning">
                <CircleAlert aria-hidden="true" className="size-3.5" />
                AI was {Math.round((event.confidence ?? 0) * 100)}% sure
              </span>
            )}
            {context && (
              <span>
                {stats.sets.length > 1 && `Set ${event.set_number}, `}rally {event.rally_number}
              </span>
            )}
            {unsaved ? <span>Saving</span> : event.edited_at && <span>Checked by owner</span>}
          </span>
        )}
      </span>
    </>
  );

  return (
    <div className={cn("group flex items-start rounded-sm", active && "bg-accent-soft")}>
      {canWatch ? (
        <button
          type="button"
          aria-current={active || undefined}
          onClick={() => watch(event.t)}
          className="flex min-h-11 min-w-0 flex-1 cursor-pointer gap-2 rounded-sm p-2 text-left text-sm hover:bg-sunken"
        >
          {body}
        </button>
      ) : (
        <div className="flex min-h-11 min-w-0 flex-1 gap-2 p-2 text-sm">{body}</div>
      )}
      {canEdit && !unsaved && (
        <span className="flex shrink-0">
          {review && uncertain && (
            <button
              type="button"
              aria-label="This is correct"
              title="This is correct"
              onClick={() => void confirmEvent(event)}
              className="grid size-11 cursor-pointer place-items-center rounded-md text-accent hover:bg-sunken lg:size-9"
            >
              <Check aria-hidden="true" className="size-5" />
            </button>
          )}
          <button
            type="button"
            aria-label={`Edit ${event.player ?? teams[event.team].code} ${contactText(event).toLowerCase()} at ${formatTimestamp(event.t)}`}
            title="Edit"
            onClick={() => editEvent(event)}
            className="grid size-11 cursor-pointer place-items-center rounded-md text-muted hover:bg-sunken hover:text-ink lg:size-9 lg:pointer-fine:opacity-0 lg:pointer-fine:group-hover:opacity-100 lg:pointer-fine:focus-visible:opacity-100"
          >
            <Pencil aria-hidden="true" className="size-4" />
          </button>
        </span>
      )}
    </div>
  );
});
