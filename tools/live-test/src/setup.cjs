// Test preparation ONLY: builds the test building in the local foundation (deploy/local) as the fixed test admin
// (admin/, listed in -admins there), over the Mumble protocol like an admin in a Mumble client. Creates what is
// missing and never deletes anything, so it can run again.
const { Bot, adminIdentity } = require("./bot.cjs");

const TREE = {
  Lobby: [],
  DEVELOPMENT: ["Anna's office", "Ben's office", "Clara's office", "David's office", "Eva's office", "Felix's office"],
  SALES: ["Away", "Focus room (muted)", "Kitchen", "Coffee corner", "Gregor's office", "Project room"],
  ARCHIVE: ["File room", "Deep room"], // gets a sub-channel → floor locked (too-deep)
};
const ENTER = 0x4;

(async () => {
  const admin = new Bot("SetupAdmin", { identity: adminIdentity() });
  await admin.connect();
  try {
    const find = (name, parent) => [...admin.channelStates.values()].find((c) => c.name === name && (c.parent ?? 0) === parent)?.channelId;
    const ensure = async (name, parent) => {
      if (find(name, parent) === undefined) {
        admin.send("ChannelState", { parent, name });
        await admin.until(() => find(name, parent) !== undefined);
      }
      return find(name, parent);
    };
    const place = async (id, position) => {
      if (admin.channelStates.get(id)?.position === position) return;
      admin.send("ChannelState", { channelId: id, position });
      await admin.until(() => admin.channelStates.get(id)?.position === position);
    };
    const ids = {};
    let pos = 0;
    for (const [floor, rooms] of Object.entries(TREE)) {
      ids[floor] = await ensure(floor, 0);
      await place(ids[floor], pos++);
      let rpos = 0;
      for (const r of rooms) {
        ids[r] = await ensure(r, ids[floor]);
        await place(ids[r], rpos++);
      }
    }
    ids.deep = await ensure("Subchannel", ids["Deep room"]);
    // Link Kitchen <-> Coffee corner (one side; the server makes it symmetric)
    const linked = () => (admin.channelStates.get(ids["Kitchen"])?.links ?? []).includes(ids["Coffee corner"]);
    if (!linked()) {
      admin.send("ChannelState", { channelId: ids["Kitchen"], linksAdd: [ids["Coffee corner"]] });
      await admin.until(linked);
    }
    // Gregor's office: deny Enter for all
    admin.send("ACL", { channelId: ids["Gregor's office"], inheritAcls: true, acls: [{ applyHere: true, applySubs: true, inherited: false, group: "all", grant: 0, deny: ENTER }], groups: [] });
    // Root description with the Ruumble address (ADR-0010); RUUMBLE_URL for the local live test
    // RUUMBLE_DESC_PAD extends the description beyond 128 characters: then Mumble only sends a hash (ADR-0010)
    const pad = process.env.RUUMBLE_DESC_PAD ? "<p>" + "Welcome to Acme HQ. ".repeat(6) + "</p>" : "";
    const description = `${pad}Here are a few important settings for Ruumble:\n\n- ruumble: ${process.env.RUUMBLE_URL ?? "http://ruumble:64080"}\n\nThanks.`;
    admin.send("ChannelState", { channelId: 0, description });
    // the ACL and the description are applied in the order sent: once the description is back, both are in (an
    // unchanged description may not be sent again, so this only waits a moment for it)
    await admin.until(() => admin.channelStates.get(0)?.description === description, 3000).catch(() => {});
    console.log(JSON.stringify(ids));
  } finally {
    admin.close();
  }
})().catch((e) => { console.error(e); process.exit(1); });
