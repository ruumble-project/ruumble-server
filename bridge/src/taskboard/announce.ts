/**
 * What happened on a task board (#29), passed on when the foundation's Watch reports it: to the web UIs of everyone
 * who may enter the channel (the plaque on the room) and as a line to the Mumble log of the people in the room, and of
 * the people involved who are elsewhere (site office ADR-0031, open question 3: the service writes the lines, in each
 * person's language).
 */
import { PROTOCOL_VERSION, type TaskEvent, type TaskPerson } from "@ruumble/protocol";
import type { Hub } from "../hub.ts";
import type { TaskEvent as FTaskEvent } from "../gen/ruumble/foundation/v1/taskboard_pb.js";
import { taskText } from "./notify.ts";
import { eventOf, type Tasks } from "./tasks.ts";

export type AnnounceHub = Pick<Hub, "personById" | "pluginsIn" | "toUisMayEnter">;

/**
 * `byCertHash`: the certificate of whoever did it, whose own plugin gets no line. `plus`: the people with +1 on the
 * request (the event carries only their number; done, solved and reopen do not change them).
 */
export function announce(hub: AnnounceHub, event: TaskEvent, byCertHash: string, plus: TaskPerson[] = []): void {
  hub.toUisMayEnter(event.channelId, { v: PROTOCOL_VERSION, type: "taskboard", event });
  // the people in the room, except whoever did it
  for (const plugin of hub.pluginsIn(event.channelId, byCertHash)) plugin.send({ v: PROTOCOL_VERSION, type: "notify", text: taskText(event, plugin.locale) });
  // the people involved who are elsewhere: the target of a new request, the asker, the helper, those with +1
  const kind = event.kind;
  const concerned: { person: string; forYou: boolean }[] =
    kind === "asked" ? (event.target ? [{ person: event.target.person, forYou: true }] : [])
    : kind === "plus" ? []
    : [
        { person: event.asker.person, forYou: kind === "taken" },
        ...(event.helper ? [{ person: event.helper.person, forYou: kind === "thanks" }] : []),
        ...(kind === "done" || kind === "solved" || kind === "reopened" ? plus.map((p) => ({ person: p.person, forYou: false })) : []),
      ];
  const told = new Set<string>([event.by.person]);
  for (const c of concerned) {
    if (told.has(c.person)) continue;
    told.add(c.person);
    const person = hub.personById(c.person);
    if (!person || (person.channelId === event.channelId && !c.forYou)) continue; // in the room: has the room's line
    person.notify(taskText(event, person.locale, c.forYou));
  }
}

/** what to do with each event of the foundation's Watch (FoundationOptions.onTaskEvent) */
export function taskEventHandler(hub: AnnounceHub & Pick<Hub, "channelName">, tasks: Pick<Tasks, "get">): (e: FTaskEvent) => void {
  return (e) => {
    const event = eventOf(e, hub.channelName(e.channelId));
    if (event) announce(hub, event, e.by?.certHash ?? "", tasks.get(e.requestId)?.plus ?? []);
  };
}
