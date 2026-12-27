const $ = id => document.getElementById(id);
const canvas = $("canvas"), ctx = canvas.getContext("2d");
const userId = sessionStorage.userId ??= Math.random().toString(36).slice(2);
const hub = new signalR.HubConnectionBuilder().withUrl("/hub").withAutomaticReconnect().build();
const shapes = new Map(), previews = new Map();
let boardId, tool = "pen", draft, start, original, view = { x: 0, y: 0, zoom: 1 };

for (const name of ["move", "pen", "rectangle", "circle", "text", "eraser"]) {
  const button = document.createElement("button");
  button.textContent = name[0].toUpperCase() + name.slice(1);
  button.className = name === tool ? "active" : "";
  button.onclick = () => {
    tool = name;
    for (const b of $("tools").children) b.classList.toggle("active", b === button);
  };
  $("tools").append(button);
}

function draw(context, shape) {
  const first = shape.points[0];
  const last = shape.points[shape.points.length - 1];
  const width = last[0] - first[0];
  const height = last[1] - first[1];

  context.strokeStyle = shape.color;
  context.fillStyle = shape.color;
  context.lineWidth = shape.size;
  context.lineCap = "round";
  context.lineJoin = "round";
  context.beginPath();

  if (shape.type === "pen") {
    for (const point of shape.points) context.lineTo(point[0], point[1]);
  } else if (shape.type === "rectangle") {
    context.rect(first[0], first[1], width, height);
  } else if (shape.type === "circle") {
    context.ellipse(first[0] + width / 2, first[1] + height / 2, Math.abs(width / 2), Math.abs(height / 2), 0, 0, Math.PI * 2);
  } else {
    context.font = fontOf(shape);
    context.fillText(shape.text, first[0], first[1]);
  }
  context.stroke();
}

const fontOf = shape => `${14 + shape.size * 2}px system-ui`;

const sorted = list => [...list].sort((a, b) => a.order - b.order);

function render() {
  const ratio = devicePixelRatio;
  canvas.width = canvas.clientWidth * ratio;
  canvas.height = canvas.clientHeight * ratio;
  ctx.setTransform(ratio * view.zoom, 0, 0, ratio * view.zoom, ratio * view.x, ratio * view.y);
  const hidden = new Set([...previews.values()].map(p => p.shape.id));
  if (draft) hidden.add(draft.id);
  for (const s of sorted(shapes.values())) if (!hidden.has(s.id)) draw(ctx, s);
  for (const { shape, nick } of previews.values()) {
    draw(ctx, shape);
    ctx.font = "12px system-ui";
    ctx.fillText(nick, shape.points.at(-1)[0] + 8, shape.points.at(-1)[1] - 8);
  }
  if (draft) draw(ctx, draft);
  $("hint").hidden = shapes.size > 0 || draft != null;
}

function bounds(points) {
  const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

function box(shape) {
  if (shape.type !== "text") return bounds(shape.points);
  const [x, y] = shape.points[0];
  ctx.font = fontOf(shape);
  return [x, y - 14 - shape.size * 2, x + ctx.measureText(shape.text).width, y];
}

function hit([x, y]) {
  const topFirst = sorted(shapes.values()).reverse();
  return topFirst.find(shape => {
    if (shape.type === "pen") {
      return shape.points.some(p => Math.hypot(p[0] - x, p[1] - y) < 8 + shape.size);
    }
    const [left, top, right, bottom] = box(shape);
    return x >= left - 6 && x <= right + 6 && y >= top - 6 && y <= bottom + 6;
  });
}

function askText(event, position) {
  const input = document.createElement("input");
  input.className = "text-input";
  input.placeholder = "Type and press Enter";
  input.style.left = event.clientX + "px";
  input.style.top = event.clientY - 20 + "px";
  document.body.append(input);
  input.focus();

  const close = save => {
    input.onblur = null;
    const text = input.value.trim();
    input.remove();
    if (save && text) hub.invoke("Change", { ...create("text", position), text }, "Add text", true);
  };

  input.onblur = () => close(true);
  input.onkeydown = e => {
    if (e.key === "Enter") close(true);
    if (e.key === "Escape") close(false);
  };
}

const point = e => [(e.offsetX - view.x) / view.zoom, (e.offsetY - view.y) / view.zoom];
const nick = () => $("nick").value.trim() || "Guest";
const create = (type, p) => ({ id: crypto.randomUUID(), type, color: $("color").value, size: +$("size").value, points: [p], text: null, order: Date.now() * 1e4 + 621355968e9 });

function erase(p) {
  const found = hit(p);
  if (!found) return;
  shapes.delete(found.id);
  hub.invoke("Delete", found.id);
  render();
}

canvas.onpointerdown = e => {
  e.preventDefault();
  document.activeElement.blur();
  canvas.setPointerCapture(e.pointerId);
  start = point(e);
  if (tool === "eraser") erase(start);
  else if (tool === "text") {
    askText(e, start);
    start = null;
  } else if (tool === "move") {
    original = hit(start);
    draft = original && { ...original };
  } else {
    original = null;
    draft = create(tool, start);
  }
};

canvas.onpointermove = e => {
  if (!e.buttons || !start) return;
  const p = point(e);
  if (tool === "eraser") return erase(p);
  if (!draft) return;
  if (tool === "move") draft.points = original.points.map(([x, y]) => [x + p[0] - start[0], y + p[1] - start[1]]);
  else if (tool === "pen") draft.points.push(p);
  else draft.points = [start, p];
  hub.send("Preview", draft, nick());
  render();
};

canvas.onpointerup = async e => {
  const shape = draft, end = point(e);
  const moved = start && Math.hypot(end[0] - start[0], end[1] - start[1]) > 2;
  draft = null;
  if (!shape) return;
  if (moved || (!original && shape.points.length > 2)) {
    shapes.set(shape.id, shape);
    await hub.invoke("Change", shape, `${original ? "Move" : "Draw"} ${shape.type}`, !original);
  }
  await hub.send("Preview", null, "");
  render();
};

canvas.onwheel = e => {
  e.preventDefault();
  if (e.ctrlKey) {
    const zoom = Math.min(4, Math.max(.2, view.zoom * (e.deltaY < 0 ? 1.1 : .9)));
    const [x, y] = point(e);
    view = { zoom, x: e.offsetX - x * zoom, y: e.offsetY - y * zoom };
  } else {
    view.x -= e.deltaX;
    view.y -= e.deltaY;
  }
  render();
};

async function join(id) {
  boardId = id;
  const list = await hub.invoke("Join", id, userId);
  shapes.clear();
  previews.clear();
  for (const s of list) shapes.set(s.id, s);
  $("lobby").hidden = true;
  $("editor").hidden = false;
  location.hash = id;
  render();
}

function drawThumbnail(thumb, list) {
  if (list.length === 0) return;
  const context = thumb.getContext("2d");
  const [left, top, right, bottom] = bounds(list.flatMap(shape => shape.points));
  const scale = Math.min(1, 260 / (right - left || 1), 130 / (bottom - top || 1));
  context.setTransform(scale, 0, 0, scale, 20 - left * scale, 20 - top * scale);
  for (const shape of list) draw(context, shape);
}

async function showBoards() {
  const list = await hub.invoke("List");
  $("boards").replaceChildren(...list.map(board => {
    const button = document.createElement("button"), thumb = document.createElement("canvas"), title = document.createElement("span");
    const count = Object.keys(board.shapes).length;
    title.textContent = `${board.name} (${count} ${count === 1 ? "object" : "objects"})`;
    thumb.width = 300;
    thumb.height = 170;
    drawThumbnail(thumb, sorted(Object.values(board.shapes)));
    button.append(thumb, title);
    button.onclick = () => join(board.id);
    return button;
  }));
  $("empty").hidden = list.length > 0;
}

$("create").onclick = async () => {
  const name = $("name").value.trim();
  if (name) join(await hub.invoke("Create", name));
};
$("back").onclick = () => location.href = location.pathname;

function toast(message) {
  $("toast").textContent = message;
  $("toast").hidden = false;
  setTimeout(() => $("toast").hidden = true, 2500);
}

$("share").onclick = async () => {
  await navigator.clipboard.writeText(location.href);
  toast("Invite link copied");
};

onkeydown = e => {
  if (!e.ctrlKey || e.target.tagName === "INPUT" || $("editor").hidden) return;
  if (e.code === "KeyZ") hub.invoke("Undo");
  if (e.code === "KeyY") hub.invoke("Redo");
};
$("undo").onclick = () => hub.invoke("Undo");
$("redo").onclick = () => hub.invoke("Redo");
$("export").onclick = () => {
  const copy = document.createElement("canvas"), c = copy.getContext("2d");
  copy.width = canvas.width;
  copy.height = canvas.height;
  c.fillStyle = "#fff";
  c.fillRect(0, 0, copy.width, copy.height);
  c.drawImage(canvas, 0, 0);
  const link = document.createElement("a");
  link.href = copy.toDataURL("image/jpeg", .92);
  link.download = "board.jpg";
  link.click();
};
$("nick").value = localStorage.nick ?? "";
$("nick").oninput = () => localStorage.nick = $("nick").value;
onresize = render;

hub.on("Set", (id, shape) => {
  if (shape) shapes.set(id, shape);
  else shapes.delete(id);
  render();
});
hub.on("Preview", (who, shape, name) => {
  if (shape) previews.set(who, { shape, nick: name });
  else previews.delete(who);
  render();
});
hub.on("History", (undo, redo) => {
  for (const [id, label, title] of [["undo", "Undo", undo], ["redo", "Redo", redo]]) {
    $(id).textContent = title ? `${label}: ${title}` : label;
    $(id).disabled = !title;
  }
});
hub.onreconnected(() => boardId && join(boardId));
hub.onreconnecting(() => toast("Connection lost, reconnecting"));

hub.start().then(async () => {
  await showBoards();
  const id = location.hash.slice(1);
  const list = await hub.invoke("List");
  if (list.some(board => board.id === id)) await join(id);
});
