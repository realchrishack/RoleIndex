"""Run the desktop search window with python3 -IB launchpad.py."""
from pathlib import Path
from queue import Empty, Queue
import os
import shutil
import subprocess
import sys
from threading import Thread
from urllib.parse import urlsplit
import webbrowser

try:
    import tkinter as tk
    from tkinter import filedialog, messagebox, ttk, font as tkfont
except ImportError:
    raise SystemExit("This Python installation lacks Tk. Install the desktop version of "
                     "Python from https://www.python.org/downloads/ or use job_scan.py --ask.")

if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parent))
import engine
from company_picker import CompanyPicker
from job_scan import safe_link

NAVY, INK, TEAL = "#102f43", "#162f3e", "#006d67"
BG, WHITE, LINE, PALE = "#f4f7f7", "#ffffff", "#d7e4e5", "#dff3ee"
MUTED, ALERT = "#496472", "#984018"
FAMILY = {"darwin": "Helvetica Neue", "win32": "Segoe UI"}.get(sys.platform, "DejaVu Sans")
MODES = ("Any", "On-site", "Hybrid", "Remote")
RADII = (0, 10, 25, 50, 100)


def font(px=14, bold=False):
    return (FAMILY, -px, "bold" if bold else "normal")


def styles(root):
    theme = ttk.Style(root)
    theme.theme_use("clam")
    root.option_add("*TCombobox*Listbox.font", font())
    for name in ("TEntry", "TCombobox", "TSpinbox"):
        theme.configure(name, fieldbackground=WHITE, foreground=INK, bordercolor=LINE,
                        lightcolor=WHITE, darkcolor=WHITE, padding=8, arrowsize=14,
                        background=WHITE, arrowcolor=TEAL, insertcolor=INK)
        theme.map(name, bordercolor=[("focus", TEAL)], fieldbackground=[("readonly", WHITE)],
                  selectbackground=[("readonly", WHITE)], selectforeground=[("readonly", INK)])
    for name, fill, fg, hover in (("Primary", TEAL, WHITE, "#005551"),
                                  ("Soft", PALE, TEAL, "#c8eae1"),
                                  ("Tab", NAVY, "#d8ebed", "#214557"),
                                  ("Active", "#214557", WHITE, "#295367")):
        style = name + ".TButton"
        theme.configure(style, font=font(14, True), background=fill, foreground=fg,
                        padding=(16, 11 if name == "Primary" else 8), width=0,
                        borderwidth=0, focuscolor=fg, anchor="center")
        theme.map(style, background=[("active", hover)], foreground=[("disabled", "#859ba4")])
    theme.configure("Range.Toolbutton", font=font(13, True), foreground=INK,
                    background=BG, anchor="center", width=0, padding=(1, 8),
                    borderwidth=0, focuscolor=INK)
    theme.map("Range.Toolbutton", background=[("selected", TEAL), ("active", PALE)],
              foreground=[("selected", WHITE)], focuscolor=[("selected", WHITE)])
    theme.configure("Treeview", rowheight=33, font=font(), background=WHITE,
                    fieldbackground=WHITE, foreground=INK, borderwidth=0)
    theme.map("Treeview", background=[("selected", PALE)], foreground=[("selected", TEAL)])
    theme.configure("Treeview.Heading", padding=(6, 7), font=font(13, True),
                    background="#e4eff0", foreground=NAVY, relief="flat")
    theme.configure("Horizontal.TProgressbar", background=TEAL, troughcolor=PALE)


def label(parent, text="", size=14, color=INK, bold=False, wrap=0):
    return tk.Label(parent, text=text, font=font(size, bold), anchor="w", justify="left",
                    bg=parent.cget("bg"), fg=color, padx=0, pady=0, wraplength=wrap)


def button(parent, text, command, style="Soft"):
    return ttk.Button(parent, text=text, command=command, style=style + ".TButton")


def card(parent, pad=22):
    return tk.Frame(parent, bg=WHITE, highlightthickness=1, highlightbackground=LINE,
                    padx=pad, pady=pad)


def table(parent, columns, height):
    frame = tk.Frame(parent, bg=WHITE)
    tree = ttk.Treeview(frame, columns=[key for key, _, _ in columns], height=height,
                        show="headings", selectmode="browse")
    scrollbar = ttk.Scrollbar(frame, orient="vertical", command=tree.yview)
    tree.configure(yscrollcommand=scrollbar.set)
    scrollbar.pack(side="right", fill="y")
    tree.pack(fill="both", expand=True)
    for key, name, width in columns:
        tree.heading(key, text=name, anchor="w")
        tree.column(key, width=width, minwidth=48, stretch=True, anchor="w")
    tree.tag_configure("odd", background="#f7fafb")
    tree.tag_configure("hold", foreground=ALERT)
    return frame, tree


def area_worker(requests, events):
    """Coalesce stale edits. Only the main thread touches Tk."""
    while True:
        request = requests.get()
        while not requests.empty():
            request = requests.get_nowait()
        if request is None:
            return
        revision, place, miles, extras, *states = request
        state = states[0] if states else ""
        choices = []
        try:
            if place and miles:
                choices = list(engine.suggest(place))[:10]
            area = (engine.get_area("", 0, "", state=state) if state
                    else engine.get_area(place, miles, extras))
            events.put(("area", revision, area, []))
        except (ValueError, OSError) as exc:
            if any(choice.casefold() == place.casefold() for choice in choices):
                choices = []
            events.put(("area", revision, {"warning": str(exc)}, choices))
        except Exception:
            events.put(("area", revision, {"warning": "Unable to load nearby cities."}, []))


def search_worker(params, events, state="", include_boards=False, cards=()):
    try:
        result = engine.search(*params, state=state, include_boards=include_boards, cards=cards,
                               progress=lambda msg: events.put(("progress", msg)))
        events.put(("done", result))
    except (ValueError, OSError) as exc:
        events.put(("error", str(exc)))
    except Exception:
        events.put(("error", "Could not finish this search. Check the network and files, then try again."))


class Launchpad:
    def __init__(self, root):
        self.root = root
        self.busy = False
        self.result = None
        self.revision = 0
        self.timer = None
        self.events, self.requests = Queue(), Queue()
        self.inputs = []
        self.sort_by, self.descending = "", False
        root.title("RoleIndex")
        root.configure(bg=BG)
        root.geometry(f"{min(1060, root.winfo_screenwidth()-24)}x{min(760, root.winfo_screenheight()-80)}")
        root.minsize(760, 440)
        styles(root)
        if engine.INSTALLED:
            icon = engine.ROOT.parent / "AppIcon.ico"
            if sys.platform == "win32" and icon.is_file():
                root.iconbitmap(str(icon))
            self.desktop_tools()
        self.header()
        # Keep both screens usable when the available height is short.
        self.scroll = tk.Canvas(root, bg=BG, bd=0, highlightthickness=0)
        self.bar = ttk.Scrollbar(root, orient="vertical", command=self.scroll.yview)
        self.scroll.configure(yscrollcommand=self.bar.set)
        self.scroll.pack(fill="both", expand=True)
        self.body = tk.Frame(self.scroll, bg=BG, padx=30, pady=20)
        self.window = self.scroll.create_window(0, 0, anchor="n", window=self.body)
        self.scroll.bind("<Configure>", self.resize)
        self.body.bind("<Configure>", self.resize)
        root.bind_all("<MouseWheel>", self.wheel, add="+")
        root.bind_all("<Button-4>", self.wheel, add="+")
        root.bind_all("<Button-5>", self.wheel, add="+")
        root.bind_all("<FocusIn>", self.show_focus, add="+")
        self.form = tk.Frame(self.body, bg=BG)
        self.results = tk.Frame(self.body, bg=BG)
        self.search_form()
        self.results_panel()
        self.screen(False)
        Thread(target=area_worker, args=(self.requests, self.events), daemon=True).start()
        self.preview()
        root.after(60, self.pump)
        root.protocol("WM_DELETE_WINDOW", self.close)

    def close(self):
        self.requests.put(None)
        self.root.destroy()

    def resize(self, event):
        width, height = self.scroll.winfo_width(), self.scroll.winfo_height()
        if width < 2:
            return
        self.scroll.coords(self.window, width // 2, 0)
        self.scroll.itemconfigure(self.window, width=min(1080, width))
        total = self.body.winfo_reqheight()
        self.scroll.configure(scrollregion=(0, 0, width, max(height, total)))
        if total > height and not self.bar.winfo_manager():
            self.bar.pack(side="right", fill="y", before=self.scroll)
        elif total <= height and self.bar.winfo_manager():
            self.bar.pack_forget()

    def wheel(self, event):
        if not self.bar.winfo_manager() or not isinstance(event.widget, tk.Widget):
            return
        if isinstance(event.widget, (ttk.Treeview, ttk.Combobox, tk.Text)):
            return
        up = event.num == 4 or (event.num != 5 and event.delta > 0)
        self.scroll.yview_scroll(-1 if up else 1, "units")

    def show_focus(self, event):
        widget = event.widget
        if self.bar.winfo_manager() and str(widget).startswith(str(self.body) + "."):
            y = widget.winfo_rooty() - self.scroll.winfo_rooty()
            if y < 0 or y + widget.winfo_height() > self.scroll.winfo_height():
                top = widget.winfo_rooty() - self.body.winfo_rooty()
                self.scroll.yview_moveto(max(0, top - 42) / max(1, self.body.winfo_height()))

    def desktop_tools(self):
        menu = tk.Menu(self.root)
        tools = tk.Menu(menu, tearoff=False)
        menu.add_cascade(label="Tools", menu=tools)
        tools.add_command(label="Open reports folder", command=lambda: self.show_file("reports"))
        tools.add_command(label="Edit extra employers", command=lambda: self.show_file("boards.txt"))
        tools.add_separator()
        tools.add_command(label="Set up optional browser helper", command=lambda: self.show_file("browser"))
        self.root.configure(menu=menu)

    def show_file(self, choice):
        try:
            if choice == "reports":
                path = engine.report_folders()[0]
                path.mkdir(mode=0o700, parents=True, exist_ok=True)
            else:
                folder = engine.data_folder()
                folder.mkdir(mode=0o700, parents=True, exist_ok=True)
                path = folder / choice
                if choice == "browser":
                    if not path.exists():
                        shutil.copytree(engine.ROOT / choice, path, copy_function=shutil.copyfile)
                    if not (path / "manifest.json").is_file():
                        raise OSError("Move the existing browser folder to a new location and try again.")
                    messagebox.showinfo("Optional browser helper",
                        "In Chrome or Brave, open Manage extensions. Turn on Developer mode, "
                        "choose Load unpacked and select the browser folder shown here.\n\n"
                        + str(path) + "\n\nThis is optional. You can apply directly on an employer’s site.",
                        parent=self.root)
                elif not path.exists():
                    with path.open("xb") as dest:
                        dest.write((engine.ROOT / choice).read_bytes())
            if sys.platform == "darwin":
                subprocess.run(["/usr/bin/open", str(path)], check=True)
            else:
                os.startfile(str(path))
        except (OSError, subprocess.SubprocessError) as error:
            messagebox.showerror("Could not open this item", str(error), parent=self.root)

    def header(self):
        tk.Frame(self.root, bg="#34baa4", height=4).pack(fill="x")
        header = tk.Frame(self.root, bg=NAVY, padx=22, pady=12)
        header.pack(fill="x")
        mint = "#7fe3d1"
        self.brand_icon = tk.PhotoImage(file=str(engine.ROOT / "mark32.png"))
        tk.Label(header, image=self.brand_icon, bg=NAVY, borderwidth=0,
                 highlightthickness=0).pack(side="left", padx=(0, 8))
        if sys.platform != "darwin":
            self.window_icon = tk.PhotoImage(file=str(engine.ROOT / "RoleIndex.png"))
            self.root.iconphoto(True, self.window_icon, self.brand_icon)
        label(header, "RoleIndex", 19, WHITE, True).pack(side="left")
        families = {name.casefold(): name for name in tkfont.families(root=self.root)}
        brand_face = next((families[k] for k in ("open sans medium", "open sans", "segoe ui semibold",
                                                   "helvetica neue medium") if k in families), FAMILY)
        tk.Label(header, text="by @realchrishack", font=(brand_face, -15, "normal"), fg=mint, bg=NAVY,
                 borderwidth=0, padx=0, pady=0).pack(side="left", padx=(12, 0), pady=(2, 0))
        self.saved = button(header, "Saved reports", self.open_saved, "Tab")
        self.saved.pack(side="right", padx=(6, 0))
        self.saved.configure(state="normal" if engine.saved_reports() else "disabled")
        self.result_tab = button(header, "Results", lambda: self.screen(True), "Tab")
        self.result_tab.pack(side="right")
        self.search_tab = button(header, "Search", lambda: self.screen(False), "Active")
        self.search_tab.pack(side="right", padx=6)

    def screen(self, results):
        if self.busy or (results and self.result is None):
            return
        self.search_tab.configure(style="Tab.TButton" if results else "Active.TButton")
        if results:
            self.result_tab.configure(text="Results")
        self.result_tab.configure(style="Active.TButton" if results else "Tab.TButton",
                                  state="disabled" if self.result is None else "normal")
        (self.form if results else self.results).pack_forget()
        (self.results if results else self.form).pack(fill="both", expand=True)
        self.scroll.yview_moveto(0)
        (self.jobs if results else self.role).focus_set()

    def field(self, parent, name, variable, options=None):
        label(parent, name, 14, INK, True).pack(fill="x", pady=(0, 5))
        if options:
            widget = ttk.Combobox(parent, textvariable=variable, values=options,
                                  font=font(), state="readonly", width=10)
        else:
            widget = ttk.Entry(parent, textvariable=variable, font=font(), width=14)
        widget.pack(fill="x")
        self.inputs.append(widget)
        return widget

    def search_form(self):
        label(self.form, "Find your next role", 30, NAVY, True).pack(fill="x")
        count = sum(len(boards) for boards in engine.scan.BOARDS.values())
        label(self.form, f"Search {count} employer boards. Add results from Indeed, Glassdoor and LinkedIn below.",
              15, MUTED).pack(fill="x", pady=(5, 18))
        cards = tk.Frame(self.form, bg=BG)
        cards.pack(fill="both", expand=True)
        cards.columnconfigure(0, weight=56, uniform="pair")
        cards.columnconfigure(1, weight=44, uniform="pair")
        left, right = card(cards), card(cards)
        left.grid(row=0, column=0, sticky="nsew", padx=(0, 8))
        right.grid(row=0, column=1, sticky="nsew", padx=(8, 0))
        self.title, self.place, self.extra = [tk.StringVar() for _ in range(3)]
        self.miles = tk.IntVar(value=25)
        self.scope = tk.StringVar(value="city")
        self.state_name = tk.StringVar(value="Choose a state")
        self.mode = tk.StringVar(value="Any")
        self.days = tk.StringVar(value="4")
        self.role = self.field(left, "Job title or keywords", self.title)
        label(left, "Separate titles with commas. Leave blank for all jobs.",
              12, MUTED).pack(fill="x", pady=(4, 13))
        scope = tk.Frame(left, bg=WHITE)
        scope.pack(fill="x", pady=(0, 10))
        for i, (value, title) in enumerate((("city", "City & radius"), ("state", "Entire state"))):
            scope.columnconfigure(i, weight=1, uniform="scope")
            opt = ttk.Radiobutton(scope, text=title, value=value, variable=self.scope,
                                  style="Range.Toolbutton")
            opt.grid(row=0, column=i, padx=(4 if i else 0, 0), sticky="ew")
            self.inputs.append(opt)
        location = tk.Frame(left, bg=WHITE)
        location.pack(fill="x")
        self.city_fields = tk.Frame(location, bg=WHITE)
        self.state_fields = tk.Frame(location, bg=WHITE)
        self.city_fields.pack(fill="x")
        self.city = self.field(self.city_fields, "City or region", self.place)
        label(self.city_fields, "Use a US city and state, or leave blank for anywhere.",
              12, MUTED).pack(fill="x", pady=(4, 10))
        label(self.city_fields, "Search radius", 14, INK, True).pack(fill="x", pady=(0, 6))
        row = tk.Frame(self.city_fields, bg=WHITE)
        row.pack(fill="x")
        for i, radius in enumerate(RADII):
            row.columnconfigure(i, weight=1, uniform="r")
            opt = ttk.Radiobutton(row, text=f"{radius} mi" if radius else "City only",
                                  value=radius, variable=self.miles, style="Range.Toolbutton")
            opt.grid(row=0, column=i, padx=(0 if not i else 3, 0), sticky="ew")
            self.inputs.append(opt)
        self.state_menu = self.field(self.state_fields, "US state or territory", self.state_name,
                                     engine.STATE_NAMES)
        label(self.state_fields, "Includes locations across the state, regardless of distance.",
              12, MUTED, wrap=310).pack(fill="x", pady=(5, 0))
        row = tk.Frame(left, bg=WHITE)
        row.pack(fill="x", pady=14)
        for i in (0, 1):
            row.columnconfigure(i, weight=1, uniform="filters")
        work = tk.Frame(row, bg=WHITE)
        work.grid(row=0, column=0, sticky="ew")
        self.field(work, "Work setup", self.mode, MODES)
        period = tk.Frame(row, bg=WHITE)
        period.grid(row=0, column=1, sticky="ew", padx=(12, 0))
        label(period, "Posted within", 14, INK, True).pack(fill="x", pady=(0, 5))
        label(period, "days", 14, MUTED).pack(side="right", padx=(7, 0))
        self.day_input = ttk.Spinbox(period, from_=1, to=90, increment=1, wrap=False,
                                    textvariable=self.days, font=font(), width=4)
        self.day_input.pack(side="left", fill="x", expand=True)
        self.inputs.append(self.day_input)
        self.day_error = label(row, "", 13, ALERT, wrap=300)
        self.day_error.grid(row=1, column=0, columnspan=2, sticky="e", pady=(5, 0))
        self.day_error.grid_remove()
        self.days.trace_add("write", self.posted_hours)
        label(left, "Companies to skip (optional)", 14, INK, True).pack(fill="x", pady=(0, 5))
        self.exclude = CompanyPicker(left, engine.company_names(), font)
        self.exclude.pack(fill="x")
        self.inputs.append(self.exclude)
        self.find = button(left, "Find jobs", self.search, "Primary")
        self.find.pack(fill="x", pady=(18, 0))
        self.status = label(left, "", 13, MUTED, wrap=310)
        self.progress = ttk.Progressbar(left, mode="indeterminate", length=140)
        label(right, "Search area", 21, NAVY, True).pack(fill="x")
        self.area_title = label(right, "Anywhere", 15, TEAL, True, wrap=245)
        self.area_title.pack(fill="x", pady=(10, 4))
        self.hint = label(right, "", 13, MUTED, wrap=245)
        self.hint.pack(fill="x", pady=(0, 10))
        cities, self.cities = table(right, [("city", "Location", 140),
                                             ("distance", "Miles", 68)], 6)
        cities.pack(fill="both", expand=True)
        self.cities.bind("<ButtonRelease-1>", self.choose)
        self.cities.bind("<Return>", self.choose)
        self.cities.bind("<space>", self.choose)
        self.extra_fields = tk.Frame(right, bg=WHITE)
        self.extra_fields.pack(fill="x")
        label(self.extra_fields, "Approximate straight-line miles between places.",
              12, MUTED, wrap=242).pack(fill="x", pady=(7, 14))
        self.field(self.extra_fields, "Add more cities (optional)", self.extra)
        label(self.extra_fields, "Separate cities with a semicolon. They are included even outside the radius.",
              12, MUTED, wrap=245).pack(fill="x", pady=(5, 0))
        self.state_note = label(right, "Select Remote to also see US remote jobs that need a state eligibility check.",
                                12, MUTED, wrap=245)
        self.board_cards = {}
        self.include_boards = tk.BooleanVar(value=True)
        theme = ttk.Style(self.root)
        theme.configure("Board.TCheckbutton", font=font(13, True), background=WHITE, foreground=INK)
        check = ttk.Checkbutton(right, text="Indeed, Glassdoor & LinkedIn", variable=self.include_boards,
                                style="Board.TCheckbutton")
        check.pack(anchor="w", pady=(12, 3))
        label(right, "Send title and location for a first page of jobs. If blocked, add results from your browser.",
              12, MUTED, wrap=245).pack(fill="x", pady=(0, 6))
        controls = tk.Frame(right, bg=WHITE)
        controls.pack(fill="x")
        self.import_button = button(controls, "Add results", self.add_cards)
        self.import_button.pack(side="left")
        self.clear_button = button(controls, "Clear", self.clear_cards)
        self.inputs.extend([check, self.import_button, self.clear_button])
        self.suggesting = False
        self.scope.trace_add("write", self.change_scope)
        for var in (self.place, self.miles, self.extra, self.state_name):
            var.trace_add("write", self.preview)
        self.city.bind("<Return>", self.enter_city)

    def add_cards(self):
        paths = filedialog.askopenfilenames(title="Choose a saved results page or RoleIndex board export",
                filetypes=[("Board results", "*.html *.htm *.json"), ("All files", "*")])
        if not paths:
            return
        failed = 0
        for path in paths:
            try:
                rows = engine.primary.load_file(Path(path))
                if not rows:
                    failed += 1
                for row in rows:
                    self.board_cards[row["url"]] = row
            except (OSError, ValueError, RecursionError):
                failed += 1
        if failed:
            messagebox.showwarning("No readable jobs", f"Could not read {failed} file(s). Choose a saved search results page "
                "from Indeed, Glassdoor or LinkedIn, or use Export for desktop in the RoleIndex web app.")
        if self.board_cards:
            self.import_button.configure(text=f"Add results ({len(self.board_cards)})")
            self.clear_button.pack(side="left", padx=5)

    def clear_cards(self):
        self.board_cards.clear()
        self.import_button.configure(text="Add results")
        self.clear_button.pack_forget()

    def change_scope(self, *_):
        statewide = self.scope.get() == "state"
        if statewide:
            self.city_fields.pack_forget()
            self.extra_fields.pack_forget()
            self.state_fields.pack(fill="x")
            self.state_note.pack(fill="x", pady=(10, 0))
        else:
            self.state_fields.pack_forget()
            self.state_note.pack_forget()
            self.city_fields.pack(fill="x")
            self.extra_fields.pack(fill="x")
        self.cities.configure(displaycolumns=("city",) if statewide else ("city", "distance"))
        self.preview()

    def location_params(self):
        # Hidden fields retain the user's choices, but never affect the active search.
        if self.scope.get() == "state":
            return "", 0, "", self.state_name.get()
        return self.place.get().strip(), self.miles.get(), self.extra.get().strip(), ""

    def preview(self, *_):
        self.revision += 1
        if self.timer is not None:
            self.root.after_cancel(self.timer)
        self.timer = None
        self.suggesting = False
        self.cities.delete(*self.cities.get_children())
        if self.busy:
            return
        self.status.pack_forget()
        if self.scope.get() == "state" and self.state_name.get() not in engine.STATE_NAMES:
            self.area_title.configure(text="Choose a state")
            self.hint.configure(text="Select a state from the list to preview its cities.", fg=MUTED)
            self.find.state(["disabled"])
            return
        self.find.state(["!disabled"])
        self.area_title.configure(text="Checking your search area…")
        self.hint.configure(text="")
        self.timer = self.root.after(240, self.request_area)

    def request_area(self):
        self.timer = None
        self.requests.put((self.revision, *self.location_params()))

    def draw_area(self, revision, area, choices):
        if revision != self.revision:
            return
        statewide = self.scope.get() == "state"
        self.suggesting = bool(choices)
        places = area.get("places", [])
        if self.suggesting:
            title = "Choose your city"
            hint = "Click a location below or type the full city and state."
            places = [(c, None) for c in choices]
        elif "places" not in area:
            title = "Check the location"
            hint = area["warning"]
            if not statewide and "City only" not in hint:
                hint += " Choose City only to search by text."
        elif statewide:
            title = area["label"]
            hint = area.get("warning") or (f"{len(places):,} places and statewide listings" if places
                                             else "Includes listings that name this state.")
        else:
            title = area["label"] or "Anywhere"
            hint = area.get("warning") or (f"{len(places):,} locations included" if places
                                          else "Enter a city to preview nearby places.")
        self.area_title.configure(text=title)
        self.hint.configure(text=hint, fg=ALERT if area.get("warning") and not choices else MUTED)
        self.cities.heading("distance", text="Select" if self.suggesting else "Miles")
        self.fill_places(revision, places)

    def fill_places(self, revision, places, start=0):
        # Keep the window responsive while displaying states with thousands of cities.
        if revision != self.revision:
            return
        end = min(len(places), start + 80)
        for i in range(start, end):
            city, miles = places[i]
            distance = "Choose" if self.suggesting else (f"{miles:.1f}" if miles is not None else "Included")
            self.cities.insert("", "end", values=(city, distance), tags=("odd",) if i % 2 else ())
        if end < len(places):
            self.root.after(8, self.fill_places, revision, places, end)

    def choose(self, event):
        if not self.suggesting or self.busy:
            return
        key = self.cities.identify_row(event.y) if event.type == tk.EventType.ButtonRelease else self.cities.focus()
        if key:
            self.place.set(self.cities.set(key, "city"))
            self.city.focus_set()
            return "break"

    def enter_city(self, event):
        if self.suggesting and self.cities.get_children():
            self.cities.focus_set()
            first = self.cities.get_children()[0]
            self.cities.selection_set(first)
            self.cities.focus(first)
            return "break"

    def posted_hours(self, *_):
        try:
            hours = engine.days_to_hours(self.days.get())
        except ValueError as exc:
            self.day_error.configure(text=str(exc))
            self.day_error.grid()
            return None
        self.day_error.grid_remove()
        return hours

    def search(self):
        if self.busy:
            return
        hours = self.posted_hours()
        if hours is None:
            self.day_input.focus_set()
            return
        place, miles, extras, state = self.location_params()
        if self.scope.get() == "state" and state not in engine.STATE_NAMES:
            self.state_menu.focus_set()
            return
        values = (self.title.get().strip(), place, miles, extras,
                  "" if self.mode.get() == "Any" else self.mode.get(),
                  hours, self.exclude.selected())
        self.busy = True
        for widget in self.inputs + [self.find, self.result_tab]:
            widget.state(["disabled"])
        self.find.configure(text="Searching…")
        self.progress.pack(fill="x", pady=(10, 0))
        self.progress.start(15)
        self.status.configure(text="Preparing your search…", fg=MUTED)
        self.status.pack(fill="x", pady=(6, 0))
        self.root.after_idle(lambda: self.scroll.yview_moveto(1))
        Thread(target=search_worker, args=(values, self.events, state, self.include_boards.get(), tuple(self.board_cards.values())), daemon=True).start()

    def pump(self):
        while True:
            try:
                kind, *data = self.events.get_nowait()
            except Empty:
                break
            if kind == "area":
                self.draw_area(*data)
            elif kind == "progress":
                self.status.configure(text=data[0])
            else:
                self.busy = False
                for widget in self.inputs + [self.find]:
                    widget.state(["!disabled"])
                self.find.configure(text="Find jobs")
                self.progress.stop()
                self.progress.pack_forget()
                if kind == "done":
                    self.status.pack_forget()
                    self.result = data[0]
                    self.populate()
                    self.screen(True)
                else:
                    if self.result is not None:
                        self.result_tab.configure(text="Last results", state="normal")
                    self.status.configure(text=data[0], fg=ALERT)
                    self.root.after_idle(lambda: self.scroll.yview_moveto(1))
        self.root.after(60, self.pump)

    def results_panel(self):
        top = tk.Frame(self.results, bg=BG)
        top.pack(fill="x")
        self.summary = label(top, "", 28, NAVY, True)
        self.summary.pack(side="left")
        button(top, "Open report", self.open_report, "Primary").pack(side="right")
        button(top, "Edit search", lambda: self.screen(False)).pack(side="right", padx=10)
        self.criteria = label(self.results, "", 14, TEAL, True, wrap=670)
        self.criteria.pack(fill="x", pady=(6, 0))
        self.coverage = label(self.results, "", 14, MUTED, wrap=660)
        self.coverage.pack(fill="x", pady=(6, 4))
        self.board_stats = label(self.results, "", 13, TEAL, wrap=675)
        self.board_stats.pack(fill="x")
        self.notice = label(self.results, "", 13, ALERT, wrap=680)
        self.notice.pack(fill="x", pady=(0, 7))
        tools = tk.Frame(self.results, bg=BG)
        tools.pack(fill="x", pady=(0, 10))
        self.view = tk.StringVar(value="All roles")
        filters = ("All roles", "Dated", "Eligibility", "Verify date", "On hold")
        for item in filters:
            option = ttk.Radiobutton(tools, text="  " + item + "  ", variable=self.view, value=item,
                                     command=self.draw_jobs, style="Range.Toolbutton")
            if item == "Eligibility":
                self.eligibility = option
            else:
                option.pack(side="left", padx=(0, 4))
            if item == "Verify date":
                self.verify_date = option
        self.shown = label(tools, "", 13, MUTED)
        self.shown.pack(side="right")
        self.columns = [("title", "Role", 210), ("company", "Company", 120),
                        ("location", "Location", 135), ("distance", "Distance", 94),
                        ("date", "Posted", 95)]
        label(self.results, "Click a role to open the posting. Click another column to preview it. "
              "Press Enter to open the selected role.", 13, MUTED, wrap=665).pack(fill="x", pady=(0, 7))
        frame, self.jobs = table(self.results, self.columns, 6)
        frame.pack(fill="both", expand=True)
        self.hovered_role = self.pressed_role = ""
        self.jobs.tag_configure("hover", background=PALE, foreground=TEAL)
        self.jobs.bind("<<TreeviewSelect>>", self.show_job)
        self.jobs.bind("<Motion>", self.hover_role)
        self.jobs.bind("<Leave>", lambda event: self.hover_role())
        self.jobs.bind("<ButtonPress-1>", self.press_role)
        self.jobs.bind("<ButtonRelease-1>", self.release_role)
        self.jobs.bind("<Return>", self.activate_role)
        self.jobs.bind("<KP_Enter>", self.activate_role)
        self.details = card(self.results, 15)
        self.details.pack(fill="x", pady=(12, 0))
        self.role_link = label(self.details, "", 16, TEAL, True, wrap=610)
        self.role_link.configure(highlightthickness=1, highlightcolor=TEAL, highlightbackground=WHITE)
        self.role_link.grid(row=0, column=0, columnspan=2, sticky="w", pady=(0, 4))
        self.details.bind("<Configure>", lambda e: self.role_link.configure(wraplength=max(300, e.width - 42)))
        for event in ("<Button-1>", "<Return>", "<KP_Enter>", "<space>"):
            self.role_link.bind(event, self.activate_role)
        self.info = tk.Text(self.details, width=1, height=4, font=font(), wrap="word",
                            foreground=INK, background=WHITE, relief="flat", spacing3=3,
                            highlightthickness=0, borderwidth=0, state="disabled")
        scroller = ttk.Scrollbar(self.details, orient="vertical", command=self.info.yview)
        self.info.configure(yscrollcommand=scroller.set)
        self.info.tag_configure("heading", font=font(16, True), foreground=NAVY)
        self.info.tag_configure("facts", font=font(13, True), foreground=TEAL)
        self.info.grid(row=1, column=0, sticky="nsew")
        scroller.grid(row=1, column=1, sticky="ns")
        self.details.columnconfigure(0, weight=1)
        row = tk.Frame(self.details, bg=WHITE)
        row.grid(row=2, column=0, columnspan=2, sticky="ew", pady=(10, 0))
        self.view_job = button(row, "View job", lambda: self.open_job("url"))
        self.application = button(row, "Open application", lambda: self.open_job("apply_url"), "Primary")
        self.domains = label(row, "", 12, MUTED, wrap=310)
        self.domains.pack(side="left")
        self.application.pack(side="right")
        self.view_job.pack(side="right", padx=9)

    def populate(self):
        result = self.result
        jobs = result["jobs"]
        self.saved.configure(state="normal")
        self.criteria.configure(text=result.get("criteria", ""))
        count = len(jobs)
        self.summary.configure(text=f"{count:,} " + ("role" if count == 1 else "roles") + " to review")
        dated = sum(bool(row["recent"]) for row in jobs)
        checks = sum(bool(row["recent"] and row.get("remote_check")) for row in jobs)
        if checks:
            self.eligibility.pack(side="left", padx=(0, 4), before=self.verify_date)
        else:
            self.eligibility.pack_forget()
        breakdown = f"{dated-checks:,} dated    ·    "
        if checks:
            breakdown += f"{checks:,} for eligibility review    ·    "

        failed, sources = result["failed"], result["sources"]
        self.coverage.configure(text=breakdown + f'{count-dated:,} for date review    ·    '
                                f'{result["records"]:,} listings checked    ·    '
                                f'{sources-failed} of {sources} sources read')
        self.board_stats.configure(text=result.get("board_stats", ""))
        self.notice.configure(text=result.get("warning") or (
            f"{failed} unavailable. Open the report for details." if failed else ""))
        self.view.set("All roles")
        self.sort_by, self.descending = "", False
        self.draw_jobs()

    def order_by(self, key):
        self.descending = not self.descending if self.sort_by == key else key == "date"
        self.sort_by = key
        self.draw_jobs()

    def draw_jobs(self):
        rows = self.result["jobs"]
        mode = self.view.get()
        statewide = bool(self.result.get("state"))
        visible = [i for i, row in enumerate(rows) if mode == "All roles" or
                   (mode == "Dated" and row["recent"] and not row.get("remote_check")) or
                   (mode == "Eligibility" and row["recent"] and row.get("remote_check")) or
                   (mode == "Verify date" and not row["recent"]) or
                   (mode == "On hold" and row["held"])]
        key = self.sort_by
        if key:
            field = {"distance": "distance" if statewide else "miles", "date": "timestamp"}.get(key, key)
            def order(i):
                value = rows[i].get(field)
                return value.casefold() if isinstance(value, str) else value
            known = [i for i in visible if order(i) is not None]
            visible = (sorted(known, key=order, reverse=self.descending)
                       + [i for i in visible if order(i) is None])
        hint = "" if self.eligibility.winfo_manager() else "   ·   Click a heading to sort"
        self.shown.configure(text=f"{len(visible):,} shown" + hint)
        self.hover_role()
        self.pressed_role = ""
        self.jobs.delete(*self.jobs.get_children())
        for name, title, _ in self.columns:
            if name == "distance" and statewide:
                title = "Area"
            arrow = ("  ▼" if self.descending else "  ▲") if name == key else ""
            self.jobs.heading(name, text=title + arrow, command=lambda k=name: self.order_by(k))
        for position, i in enumerate(visible):
            item = rows[i]
            values = [item.get(col) or "" for col, _, _ in self.columns]
            if not item["recent"]:
                values[-1] = "Verify date"
            tags = ["odd"] if position % 2 else []
            if item["held"]:
                values[0] = "On hold · " + values[0]
                tags.append("hold")
            elif self.job_url(item):
                values[0] = "↗  " + values[0]
            self.jobs.insert("", "end", iid=str(i), values=values, tags=tuple(tags))
        if visible:
            first = str(visible[0])
            self.jobs.selection_set(first)
            self.jobs.focus(first)
            self.jobs.see(first)
        self.show_job()

    @staticmethod
    def job_url(row, key="url"):
        if not row or row.get("held") or key not in ("url", "apply_url"):
            return ""
        return safe_link(row.get(key))

    def role_at(self, event):
        # Stable row IDs refer to the original job, even after sorting or filtering.
        if (not self.result or self.jobs.identify_region(event.x, event.y) != "cell"
                or self.jobs.identify_column(event.x) != "#1"):
            return ""
        iid = self.jobs.identify_row(event.y)
        return iid if iid and self.job_url(self.result["jobs"][int(iid)]) else ""

    def hover_role(self, event=None):
        iid = self.role_at(event) if event else ""
        if iid == self.hovered_role:
            return
        if self.hovered_role:
            self.jobs.item(self.hovered_role, tags=self.previous_tags)
        self.hovered_role = iid
        self.jobs.configure(cursor="hand2" if iid else "")
        if iid:
            self.previous_tags = self.jobs.item(iid, "tags")
            self.jobs.item(iid, tags=("hover",))

    def press_role(self, event):
        self.pressed_role = self.role_at(event)

    def release_role(self, event):
        iid, self.pressed_role = self.pressed_role, ""
        if iid and self.role_at(event) == iid:
            self.jobs.selection_set(iid)
            self.jobs.focus(iid)
            self.open_job("url")

    def activate_role(self, event):
        self.open_job("url")
        return "break"

    def selected(self):
        ids = self.jobs.selection()
        return self.result["jobs"][int(ids[0])] if self.result and ids else None

    def show_job(self, event=None):
        row = self.selected()
        self.info.configure(state="normal")
        self.info.delete("1.0", "end")
        if row:
            linked = bool(self.job_url(row))
            title = ("On hold · " if row["held"] else "") + row["title"]
            self.role_link.configure(text=title + (" ↗" if linked else ""),
                                     font=font(16, True) + (("underline",) if linked else ()),
                                     fg=TEAL if linked else NAVY, takefocus=linked,
                                     cursor="hand2" if linked else "")
            self.role_link.grid()
            facts = (row["company"], row["location"], row["distance"], row["workplace"], row["pay"], row["date"])
            self.info.insert("end", " · ".join(x for x in facts if x) + "\n", "facts")
            summary = row.get("summary", "")
            if summary:
                self.info.insert("end", summary + "\n")
            self.info.insert("end", row["reason"])
        else:
            self.role_link.grid_remove()
            text = ("No jobs in this view. Select All roles." if self.result["jobs"] else
                    "No roles matched your filters. Try another area, a longer time window or fewer keywords.")
            self.info.insert("end", text, "heading")
        self.info.yview_moveto(0)
        self.info.configure(state="disabled")
        hosts = []
        for key, btn, name in (("url", self.view_job, "Job"), ("apply_url", self.application, "Application")):
            url = self.job_url(row, key)
            btn.configure(state="normal" if url else "disabled")
            if url:
                hosts.append(name + " at " + urlsplit(url).hostname)
        if row and row["held"]:
            hosts = ["Check your history before applying."]
        self.domains.configure(text="\n".join(hosts))
        if len(hosts) == 2:
            if not self.application.winfo_manager():
                self.application.pack(side="right", before=self.view_job)
        else:
            self.application.pack_forget()

    def open_job(self, key):
        url = self.job_url(self.selected(), key)
        if url:
            self.open_tab(url)

    def open_saved(self):
        folder = engine.saved_reports()
        if not folder:
            messagebox.showinfo("Saved reports", "No saved reports found in the reports folder.", parent=self.root)
            return
        name = filedialog.askopenfilename(parent=self.root, initialdir=str(folder),
                                          title="Open a saved search report",
                                          filetypes=[("Search reports", "*.html")])
        if name and Path(name).is_file() and Path(name).suffix.lower() == ".html":
            self.open_tab(Path(name).resolve().as_uri())

    def open_report(self):
        path = Path(self.result["report"])
        if path.is_file() and path.suffix.lower() == ".html":
            self.open_tab(path.resolve().as_uri())
        else:
            messagebox.showerror("Report unavailable", "The saved report was moved or deleted.", parent=self.root)

    def open_tab(self, url):
        try:
            if sys.platform == "darwin" and engine.INSTALLED:
                if subprocess.run(["/usr/bin/open", url]).returncode == 0:
                    return
            elif webbrowser.open_new_tab(url):
                return
        except (OSError, webbrowser.Error):
            pass
        messagebox.showerror("Could not open the browser",
                             "Open this address with your browser.\n\n" + url, parent=self.root)


def main():
    try:
        root = tk.Tk()
    except tk.TclError:
        raise SystemExit("Could not start the desktop window. Use a desktop Python installation "
                         "with Tk or run job_scan.py --ask.")
    Launchpad(root)
    root.mainloop()


if __name__ == "__main__":
    main()
