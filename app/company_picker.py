"""Searchable company exclusions. Selections live only in this window."""
import tkinter as tk
from tkinter import ttk
import unicodedata

from job_scan import employer_key


WHITE, TEAL, INK, PALE = "#ffffff", "#006d67", "#162f3e", "#dff3ee"


def _search(name):
    text = unicodedata.normalize("NFKD", name.casefold())
    return "".join(c for c in text if c.isalnum() or c in "+#")


def _position(x, y, w, h, width, height):
    """Prefer the space below the field, then above. Stay inside the window."""
    panel_width = min(max(w, 350), width - 16)
    below, above = height - y - h - 12, y - 12
    panel_height = min(376, height - 16, max(270, below, above))
    down = below >= panel_height or below >= above
    top = y + h + 4 if down else y - panel_height - 4
    return (max(8, min(x, width - panel_width - 8)),
            max(8, min(top, height - panel_height - 8)), panel_width, panel_height)


class CompanyPicker(ttk.Frame):
    """A button and an in-window popover with a virtual list of checkboxes."""

    def __init__(self, parent, names, font):
        super().__init__(parent)
        self.font = font
        self.host = self.winfo_toplevel()
        self.names = {}
        for raw in names:
            name = " ".join(raw.split())
            key = employer_key(name)
            if key:
                self.names.setdefault(key, name)
        self.lookup = {key: _search(value) for key, value in self.names.items()}
        self.picks = {}
        self.panel = None
        self.opened = False
        style = ttk.Style(self)
        style.configure("Picker.TButton", font=font(), padding=8, width=12, anchor="w",
                        foreground=INK, background=WHITE, bordercolor="#b9ccce")
        style.map("Picker.TButton", background=[("active", PALE)])
        style.configure("Picker.TCheckbutton", font=font(), foreground=INK,
                        background=WHITE, padding=(3, 5), anchor="w")
        style.map("Picker.TCheckbutton", background=[("selected", PALE), ("active", "#f4f7f7")],
                  foreground=[("selected", TEAL)])
        self.button = ttk.Button(self, style="Picker.TButton", command=self._toggle)
        self.button.pack(fill="x")
        self._summary()

    def selected(self):
        # A single company name may include commas.
        return list(self.picks.values())

    def state(self, statespec=None):
        if statespec and "disabled" in statespec:
            self._close()
        self.button.state(statespec)
        return super().state(statespec)

    def _summary(self):
        names = self.selected()
        if names:
            first = names[0] if len(names[0]) <= 19 else names[0][:18] + "…"
            text = f"{len(names)} selected · {first}" + (" …" if len(names) > 1 else "")
        else:
            text = "Choose companies"
        self.button.configure(text=text + "    ▾")
        if self.panel is not None:
            self.only.configure(text=f"Selected only ({len(names)})")
            self.clear.configure(state="normal" if names else "disabled")

    def _build(self):
        # An overlay avoids a second window, OS-specific focus grabs and clipped menus.
        p = self.panel = tk.Frame(self.host, bg=WHITE, highlightthickness=1,
                                  highlightbackground=TEAL, padx=12, pady=10)
        self.query = tk.StringVar(p)
        self.selected_only = tk.BooleanVar(p, False)
        tk.Label(p, text="Search companies or add a name", font=self.font(13, True),
                 bg=WHITE, fg=INK, anchor="w").pack(fill="x", pady=(0, 5))
        bar = tk.Frame(p, bg=WHITE)
        bar.pack(fill="x")
        self.entry = ttk.Entry(bar, textvariable=self.query, width=12, font=self.font())
        self.entry.pack(side="left", fill="x", expand=True)
        self.entry.bind("<Return>", self._add)
        self.add = ttk.Button(bar, text="Add", command=self._add, style="Soft.TButton")
        self.add.pack(side="right", padx=(6, 0))
        tools = tk.Frame(p, bg=WHITE)
        tools.pack(fill="x", pady=(6, 4))
        self.only = ttk.Checkbutton(tools, variable=self.selected_only,
                                    command=self._show_selected, style="Picker.TCheckbutton")
        self.only.pack(side="left")
        self.clear = ttk.Button(tools, text="Clear all", command=self._clear, style="Soft.TButton")
        self.clear.pack(side="right")
        footer = tk.Frame(p, bg=WHITE)
        footer.pack(side="bottom", fill="x", pady=(8, 0))
        self.count = tk.Label(footer, bg=WHITE, fg=TEAL, font=self.font(13, True))
        self.count.pack(side="left")
        ttk.Button(footer, text="Done", command=self._done,
                   style="Primary.TButton").pack(side="right")
        self.listbox = tk.Frame(p, bg=WHITE)
        self.listbox.pack(fill="both", expand=True)
        self.scroll = ttk.Scrollbar(self.listbox, orient="vertical", command=self._scroll)
        self.scroll.pack(side="right", fill="y")
        self.empty = tk.Label(self.listbox, bg=WHITE, fg=INK, font=self.font(13))
        self.rows = []
        for i in range(12):
            value = tk.BooleanVar(p, False)
            box = ttk.Checkbutton(self.listbox, variable=value, style="Picker.TCheckbutton",
                                  command=lambda pos=i: self._choose(pos))
            self.rows.append((box, value))
        self.visible = []
        self.offset = 0
        self.page = 1
        self.listbox.bind("<Configure>", self._resize)
        self.query.trace_add("write", self._filter)
        self.host.bind("<ButtonPress-1>", self._outside, add="+")
        self.host.bind("<Escape>", self._done, add="+")
        self.host.bind("<Configure>", self._anchor, add="+")
        self.bind("<Unmap>", self._close, add="+")
        for event in ("<MouseWheel>", "<Button-4>", "<Button-5>"):
            self.host.bind(event, self._wheel, add="+")

    def _toggle(self):
        if self.opened:
            self._done()
            return
        if self.panel is None:
            self._build()
        self.opened = True
        self.selected_only.set(False)
        self.query.set("")
        self._summary()
        self._anchor()
        self.panel.lift()
        self.entry.focus_set()

    def _anchor(self, event=None):
        if not self.opened or (event is not None and event.widget != self.host):
            return
        h = self.host
        x, y, w, height = _position(self.winfo_rootx() - h.winfo_rootx(),
                                    self.winfo_rooty() - h.winfo_rooty(),
                                    self.winfo_width(), self.winfo_height(),
                                    h.winfo_width(), h.winfo_height())
        self.panel.place(x=x, y=y, width=w, height=height)

    def _outside(self, event):
        if self.opened and event.widget != self.button and not self._inside(event.widget):
            self._close()

    def _inside(self, widget):
        return widget == self.panel or str(widget).startswith(str(self.panel) + ".")

    def _close(self, event=None):
        if self.opened:
            self.opened = False
            self.panel.place_forget()

    def _done(self, event=None):
        if self.opened:
            self._close()
            self.button.focus_set()
            return "break"

    def _resize(self, event):
        height = self.rows[0][0].winfo_reqheight()
        self.page = max(1, min(len(self.rows), event.height // max(1, height)))
        self._draw()

    def _show_selected(self):
        self.query.set("")

    def _filter(self, *_):
        needle = _search(self.query.get())
        only = self.selected_only.get()
        self.visible = [key for key, value in self.lookup.items()
                        if needle in value and (not only or key in self.picks)]
        self.offset = 0
        self._draw()

    def _draw(self):
        exact = employer_key(self.query.get())
        self.add.configure(state="normal" if exact and exact not in self.picks else "disabled")
        n = len(self.visible)
        self.offset = max(0, min(self.offset, n - self.page))
        self.scroll.set(self.offset / max(n, 1), min(1, (self.offset + self.page) / max(n, 1)))
        self.count.configure(text=f'{n:,} {"company" if n == 1 else "companies"}')
        self.empty.pack_forget()
        for pos, (box, value) in enumerate(self.rows):
            if pos < self.page and self.offset + pos < n:
                key = self.visible[self.offset + pos]
                box.configure(text=self.names[key])
                value.set(key in self.picks)
                box.pack(fill="x")
            else:
                box.pack_forget()
        if not n:
            self.empty.configure(text="No matches. Add a company above." if self.query.get()
                                 else "No companies selected.")
            self.empty.pack(fill="x", pady=5)

    def _scroll(self, action, number, unit=None):
        if action == "moveto":
            self.offset = round(float(number) * len(self.visible))
        else:
            self.offset += int(number) * (self.page if unit == "pages" else 1)
        self._draw()

    def _wheel(self, event):
        if self.opened:
            if self._inside(event.widget):
                up = event.num == 4 or (event.num != 5 and event.delta > 0)
                self._scroll("scroll", -2 if up else 2)
                return "break"
            self._close()

    def _choose(self, pos):
        key = self.visible[self.offset + pos]
        if key in self.picks:
            del self.picks[key]
        else:
            self.picks[key] = self.names[key]
        self._summary()
        if self.selected_only.get():
            self._filter()
        else:
            self._draw()

    def _add(self, event=None):
        name = " ".join(self.query.get().split())
        key = employer_key(name)
        if key:
            self.picks[key] = self.names.setdefault(key, name)
            self.lookup[key] = _search(self.names[key])
            self._summary()
            self.selected_only.set(False)
            self.query.set("")
            self.offset = self.visible.index(key)
            self._draw()
            self.entry.focus_set()
        return "break"

    def _clear(self):
        self.picks.clear()
        self.selected_only.set(False)
        self.query.set("")
        self._summary()
