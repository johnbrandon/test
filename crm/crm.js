/* ==========================================================================
   Mini CRM — a small SuiteCRM-style contact manager in one file.

   No dependencies, no build step, no server. Your CSV is parsed in the
   browser and the resulting records live in localStorage, so contact data
   never leaves the machine it was imported on.

   Layout of this file:
     1. Small DOM / formatting helpers
     2. CSV reading and writing
     3. Field schema + CSV header auto-detection
     4. The store (load, save, mutate)
     5. Router
     6. Views: dashboard, contacts, contact detail/edit, accounts, import
   ========================================================================== */
(function () {
  "use strict";

  /* ======================================================================
     1. Helpers
     ====================================================================== */

  var $ = function (sel, root) {
    return (root || document).querySelector(sel);
  };

  /* Tiny hyperscript. Everything user-supplied goes in as a text node or a
     property, never as HTML, so a contact called `<img onerror=...>` is just
     an odd name rather than a script. */
  function h(tag, attrs) {
    var el = document.createElement(tag);
    var children = Array.prototype.slice.call(arguments, 2);

    if (attrs && (typeof attrs !== "object" || attrs instanceof Node || Array.isArray(attrs))) {
      children.unshift(attrs);
      attrs = null;
    }

    Object.keys(attrs || {}).forEach(function (k) {
      var v = attrs[k];
      if (v === null || v === undefined || v === false) return;
      if (k === "class") el.className = v;
      else if (k.slice(0, 2) === "on" && typeof v === "function") {
        el.addEventListener(k.slice(2), v);
      } else if (
        k === "value" || k === "checked" || k === "disabled" ||
        k === "selected" || k === "textContent" || k === "htmlFor"
      ) {
        el[k] = v;
      } else {
        el.setAttribute(k, v === true ? "" : v);
      }
    });

    (function add(list) {
      list.forEach(function (c) {
        if (c === null || c === undefined || c === false || c === "") return;
        if (Array.isArray(c)) return add(c);
        el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
      });
    })(children);

    return el;
  }

  function uid() {
    return (
      Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
    );
  }

  function titleCase(s) {
    return String(s).replace(/\w\S*/g, function (w) {
      return w.charAt(0).toUpperCase() + w.slice(1);
    });
  }

  function fmtDate(iso) {
    if (!iso) return "";
    var d = new Date(iso);
    if (isNaN(d)) return "";
    return d.toLocaleString(undefined, {
      year: "numeric", month: "short", day: "numeric",
      hour: "2-digit", minute: "2-digit"
    });
  }

  function fmtDay(iso) {
    if (!iso) return "";
    var d = new Date(iso);
    if (isNaN(d)) return "";
    return d.toLocaleDateString(undefined, {
      year: "numeric", month: "short", day: "numeric"
    });
  }

  var toastTimer;
  function toast(msg) {
    var t = $("#toast");
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      t.classList.remove("show");
    }, 3200);
  }

  function debounce(fn, ms) {
    var t;
    return function () {
      var args = arguments, self = this;
      clearTimeout(t);
      t = setTimeout(function () { fn.apply(self, args); }, ms);
    };
  }

  function download(filename, text, mime) {
    // Lead with a BOM so Excel opens the export as UTF-8 rather than mangling
    // accented names.
    var blob = new Blob(["﻿" + text], {
      type: (mime || "text/csv") + ";charset=utf-8"
    });
    var url = URL.createObjectURL(blob);
    var a = h("a", { href: url, download: filename });
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  /* ======================================================================
     2. CSV in / out
     ====================================================================== */

  /* Full-fat CSV reader: quoted fields, embedded commas/newlines/quotes,
     CRLF or LF, and a BOM from Excel. Delimiter is sniffed, so semicolon-
     and tab-separated exports work too. */
  function parseCSV(text) {
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);

    var delim = sniffDelimiter(text);
    var rows = [], row = [], field = "", inQuotes = false, i = 0;

    while (i < text.length) {
      var c = text[i];

      if (inQuotes) {
        if (c === '"') {
          if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
          inQuotes = false; i++; continue;
        }
        field += c; i++; continue;
      }

      if (c === '"' && field === "") { inQuotes = true; i++; continue; }
      if (c === delim) { row.push(field); field = ""; i++; continue; }
      if (c === "\r" || c === "\n") {
        if (c === "\r" && text[i + 1] === "\n") i++;
        row.push(field); rows.push(row);
        row = []; field = ""; i++; continue;
      }
      field += c; i++;
    }
    if (field !== "" || row.length) { row.push(field); rows.push(row); }

    // Drop blank lines and trim surrounding whitespace on every cell.
    return rows
      .map(function (r) { return r.map(function (v) { return v.trim(); }); })
      .filter(function (r) {
        return r.some(function (v) { return v !== ""; });
      });
  }

  function sniffDelimiter(text) {
    var line = text.split(/\r?\n/, 1)[0] || "";
    var best = ",", bestCount = -1;
    [",", ";", "\t", "|"].forEach(function (d) {
      var n = line.split(d).length - 1;
      if (n > bestCount) { bestCount = n; best = d; }
    });
    return bestCount > 0 ? best : ",";
  }

  function csvCell(v) {
    var s = v === null || v === undefined ? "" : String(v);
    // Spreadsheets treat a leading =, +, - or @ as a formula, so a crafted cell
    // can execute when the export is reopened in Excel. Prefix those with an
    // apostrophe — but leave phone numbers and negative numbers alone, since
    // "+44 20 7946 0100" is data, not a formula.
    var looksLikeNumber = /^[+-][\d\s().\-/]*$/.test(s);
    if (/^[=@]/.test(s) || (/^[+-]/.test(s) && !looksLikeNumber)) s = "'" + s;
    return /["\r\n,;\t]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }

  function toCSV(rows) {
    return rows.map(function (r) {
      return r.map(csvCell).join(",");
    }).join("\r\n");
  }

  /* ======================================================================
     3. Field schema and header detection
     ====================================================================== */

  var FIELDS = [
    { key: "salutation", label: "Salutation", aliases: ["salutation", "prefix", "honorific"] },
    { key: "firstName", label: "First name", aliases: ["firstname", "first", "givenname", "given", "fname", "forename", "firstnames"] },
    { key: "lastName", label: "Last name", aliases: ["lastname", "last", "surname", "familyname", "lname", "family"] },
    { key: "fullName", label: "Full name (split into first/last)", aliases: ["name", "fullname", "contactname", "contact", "displayname", "personname"], virtual: true },
    { key: "title", label: "Job title", aliases: ["title", "jobtitle", "position", "role", "jobrole", "designation"] },
    { key: "account", label: "Account / company", aliases: ["account", "accountname", "company", "companyname", "organization", "organisation", "org", "employer", "business"] },
    { key: "department", label: "Department", aliases: ["department", "dept", "division", "team"] },
    { key: "email", label: "Email", aliases: ["email", "emailaddress", "email1", "primaryemail", "workemail", "mail", "emailaddress1", "businessemail"] },
    { key: "phone", label: "Phone (work)", aliases: ["phone", "phonenumber", "workphone", "officephone", "telephone", "tel", "phonework", "businessphone", "phone1"] },
    { key: "mobile", label: "Mobile", aliases: ["mobile", "mobilephone", "cell", "cellphone", "cellular", "phonemobile", "mobilenumber"] },
    { key: "street", label: "Street", aliases: ["street", "address", "address1", "addressline1", "streetaddress", "mailingstreet", "primaryaddressstreet"] },
    { key: "city", label: "City", aliases: ["city", "town", "mailingcity", "addresscity", "primaryaddresscity"] },
    { key: "state", label: "State / region", aliases: ["state", "province", "region", "county", "mailingstate", "primaryaddressstate"] },
    { key: "postalCode", label: "Postal code", aliases: ["zip", "zipcode", "postalcode", "postcode", "mailingzip", "primaryaddresspostalcode"] },
    { key: "country", label: "Country", aliases: ["country", "mailingcountry", "primaryaddresscountry", "nation"] },
    { key: "website", label: "Website", aliases: ["website", "url", "web", "homepage", "site", "linkedin", "webpage"] },
    { key: "source", label: "Lead source", aliases: ["source", "leadsource", "origin", "channel", "howfound"] },
    { key: "status", label: "Status", aliases: ["status", "contactstatus", "leadstatus", "stage", "lifecyclestage"] },
    { key: "tags", label: "Tags (comma separated)", aliases: ["tags", "tag", "labels", "label", "categories", "category", "segment", "groups"] },
    { key: "description", label: "Description / notes", aliases: ["description", "notes", "note", "comments", "comment", "about", "bio", "remarks"] }
  ];

  var FIELD_BY_KEY = {};
  FIELDS.forEach(function (f) { FIELD_BY_KEY[f.key] = f; });

  // Real (non-virtual) contact fields, in display order.
  var STORED_FIELDS = FIELDS.filter(function (f) { return !f.virtual; })
    .map(function (f) { return f.key; });

  var STATUSES = ["New", "Contacted", "Qualified", "Customer", "Inactive"];

  function normHeader(s) {
    return String(s).toLowerCase().replace(/[^a-z0-9]/g, "");
  }

  // Bookkeeping columns — mostly from our own exports — that are regenerated
  // on import and so default to "Ignore" rather than becoming custom fields.
  var IGNORE_HEADERS = [
    "id", "recordid", "contactid", "rowid", "created", "createdat",
    "createddate", "updated", "updatedat", "updateddate", "modified",
    "datemodified", "dateentered"
  ];

  /* Guess which CRM field a CSV column belongs to. Exact alias match wins;
     otherwise fall back to a containment match ("Primary Email Address"). */
  function guessField(header, taken) {
    var n = normHeader(header);
    if (!n) return "";
    if (IGNORE_HEADERS.indexOf(n) !== -1) return "__ignore";

    var exact = FIELDS.filter(function (f) {
      return f.aliases.indexOf(n) !== -1;
    })[0];
    if (exact && !taken[exact.key]) return exact.key;

    var partial = FIELDS.filter(function (f) {
      return f.aliases.some(function (a) {
        return a.length > 3 && (n.indexOf(a) !== -1 || a.indexOf(n) !== -1);
      });
    })[0];
    if (partial && !taken[partial.key]) return partial.key;

    return ""; // "" means: keep as a custom field
  }

  function splitName(full) {
    var s = String(full).trim();

    // "Lovelace, Ada" is the surname-first convention, not a first name that
    // happens to end in a comma.
    var comma = s.indexOf(",");
    if (comma !== -1) {
      var last = s.slice(0, comma).trim();
      var first = s.slice(comma + 1).trim();
      if (last && first) return { firstName: first, lastName: last };
    }

    var parts = s.split(/\s+/).filter(Boolean);
    if (!parts.length) return { firstName: "", lastName: "" };
    if (parts.length === 1) return { firstName: parts[0], lastName: "" };
    return {
      firstName: parts.slice(0, -1).join(" "),
      lastName: parts[parts.length - 1]
    };
  }

  function normaliseStatus(v) {
    if (!v) return "New";
    var n = String(v).trim().toLowerCase();
    var hit = STATUSES.filter(function (s) { return s.toLowerCase() === n; })[0];
    if (hit) return hit;
    if (/customer|client|won|closed/.test(n)) return "Customer";
    if (/qualif|opportun|prospect|hot/.test(n)) return "Qualified";
    if (/contact|attempt|working|warm/.test(n)) return "Contacted";
    if (/inactive|dead|lost|cold|unsub|churn/.test(n)) return "Inactive";
    return titleCase(n);
  }

  function splitTags(v) {
    if (!v) return [];
    return String(v).split(/[,;|]/)
      .map(function (t) { return t.trim(); })
      .filter(Boolean);
  }

  /* ======================================================================
     4. Store
     ====================================================================== */

  var STORE_KEY = "minicrm.v1";

  var store = {
    contacts: [],
    meta: { importedAt: "", source: "", customColumns: [] }
  };

  function load() {
    try {
      var raw = localStorage.getItem(STORE_KEY);
      if (!raw) return;
      var data = JSON.parse(raw);
      if (data && Array.isArray(data.contacts)) {
        store.contacts = data.contacts.map(migrate);
        store.meta = Object.assign(store.meta, data.meta || {});
      }
    } catch (e) {
      console.warn("Could not read saved CRM data:", e);
    }
  }

  function migrate(c) {
    STORED_FIELDS.forEach(function (k) {
      if (k === "tags") return;
      if (typeof c[k] !== "string") c[k] = c[k] == null ? "" : String(c[k]);
    });
    c.id = c.id || uid();
    c.tags = Array.isArray(c.tags) ? c.tags : splitTags(c.tags);
    c.custom = c.custom && typeof c.custom === "object" ? c.custom : {};
    c.notes = Array.isArray(c.notes) ? c.notes : [];
    c.createdAt = c.createdAt || new Date().toISOString();
    c.updatedAt = c.updatedAt || c.createdAt;
    return c;
  }

  function save() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(store));
      return true;
    } catch (e) {
      toast(
        "Could not save — browser storage is full. Export a CSV backup, " +
        "then remove some records."
      );
      console.error(e);
      return false;
    }
  }

  function blankContact() {
    var c = { id: uid(), tags: [], custom: {}, notes: [] };
    STORED_FIELDS.forEach(function (k) { if (k !== "tags") c[k] = ""; });
    c.status = "New";
    c.createdAt = c.updatedAt = new Date().toISOString();
    return c;
  }

  function getContact(id) {
    return store.contacts.filter(function (c) { return c.id === id; })[0];
  }

  function displayName(c) {
    var n = [c.firstName, c.lastName].filter(Boolean).join(" ").trim();
    return n || c.email || c.account || "(no name)";
  }

  function touch(c) {
    c.updatedAt = new Date().toISOString();
  }

  // Every value in one lowercase string, for the search box.
  function haystack(c) {
    if (c._hay) return c._hay;
    var parts = STORED_FIELDS.map(function (k) {
      return k === "tags" ? c.tags.join(" ") : c[k];
    });
    Object.keys(c.custom).forEach(function (k) {
      parts.push(k, c.custom[k]);
    });
    c.notes.forEach(function (n) { parts.push(n.text); });
    Object.defineProperty(c, "_hay", {
      value: parts.join("  ").toLowerCase(),
      configurable: true, enumerable: false, writable: true
    });
    return c._hay;
  }

  function invalidate(c) { if (c) c._hay = null; }

  /* Accounts are derived from the contacts rather than stored separately, so
     renaming a company on a contact can never leave an orphan account. */
  function accounts() {
    var map = {};
    store.contacts.forEach(function (c) {
      var name = (c.account || "").trim();
      if (!name) return;
      var key = name.toLowerCase();
      if (!map[key]) {
        map[key] = {
          name: name, contacts: [], cities: {}, countries: {}, domains: {},
          websites: {}, updatedAt: c.updatedAt
        };
      }
      var a = map[key];
      a.contacts.push(c);
      if (c.city) a.cities[c.city] = (a.cities[c.city] || 0) + 1;
      if (c.country) a.countries[c.country] = (a.countries[c.country] || 0) + 1;
      if (c.website) a.websites[c.website] = (a.websites[c.website] || 0) + 1;
      var at = (c.email || "").split("@")[1];
      if (at) a.domains[at] = (a.domains[at] || 0) + 1;
      if (c.updatedAt > a.updatedAt) a.updatedAt = c.updatedAt;
    });

    return Object.keys(map).map(function (k) {
      var a = map[k];
      a.city = topKey(a.cities);
      a.country = topKey(a.countries);
      a.domain = topKey(a.domains);
      a.website = topKey(a.websites);
      return a;
    }).sort(function (x, y) {
      return y.contacts.length - x.contacts.length ||
        x.name.localeCompare(y.name);
    });
  }

  function topKey(counts) {
    var keys = Object.keys(counts);
    if (!keys.length) return "";
    return keys.sort(function (a, b) { return counts[b] - counts[a]; })[0];
  }

  function allTags() {
    var set = {};
    store.contacts.forEach(function (c) {
      c.tags.forEach(function (t) { set[t] = (set[t] || 0) + 1; });
    });
    return Object.keys(set).sort(function (a, b) {
      return set[b] - set[a] || a.localeCompare(b);
    });
  }

  function customColumns() {
    var set = {};
    store.contacts.forEach(function (c) {
      Object.keys(c.custom).forEach(function (k) { set[k] = true; });
    });
    return Object.keys(set).sort();
  }

  /* ======================================================================
     5. Router
     ====================================================================== */

  var routes = [
    { re: /^\/?$|^\/dashboard$/, view: viewDashboard },
    { re: /^\/contacts$/, view: viewContacts },
    { re: /^\/contacts\/new$/, view: function () { return viewContactForm(null); } },
    { re: /^\/contacts\/([^/]+)\/edit$/, view: function (id) { return viewContactForm(decodeURIComponent(id)); } },
    { re: /^\/contacts\/([^/]+)$/, view: function (id) { return viewContact(decodeURIComponent(id)); } },
    { re: /^\/accounts$/, view: viewAccounts },
    { re: /^\/accounts\/(.*)$/, view: function (n) { return viewAccount(decodeURIComponent(n)); } },
    { re: /^\/import$/, view: viewImport }
  ];

  function currentPath() {
    return (location.hash || "#/dashboard").replace(/^#/, "");
  }

  function go(path) {
    if (currentPath() === path) render();
    else location.hash = "#" + path;
  }

  function render() {
    var path = currentPath();
    var main = $("#main");
    var node = null;

    for (var i = 0; i < routes.length; i++) {
      var m = path.match(routes[i].re);
      if (m) {
        node = routes[i].view.apply(null, m.slice(1));
        break;
      }
    }
    if (!node) node = viewNotFound(path);

    main.textContent = "";
    main.appendChild(node);

    // Highlight the module we're in.
    var section = path.split("/")[1] || "dashboard";
    Array.prototype.forEach.call(
      document.querySelectorAll(".app-nav a"),
      function (a) {
        if (a.getAttribute("data-nav") === section) {
          a.setAttribute("aria-current", "page");
        } else {
          a.removeAttribute("aria-current");
        }
      }
    );
    document.title = (node.dataset.title || "Mini CRM") + " — Mini CRM";
  }

  function page(title, titleAttr) {
    var el = h("div");
    el.dataset.title = titleAttr || title;
    return el;
  }

  /* ======================================================================
     6a. Dashboard
     ====================================================================== */

  function viewDashboard() {
    var root = page("Dashboard");
    var cs = store.contacts;

    root.appendChild(h("h1", "Dashboard"));
    root.appendChild(h("p", { class: "subtitle" },
      cs.length
        ? "A quick read on the " + cs.length.toLocaleString() +
          " contact" + (cs.length === 1 ? "" : "s") + " in your CRM."
        : "Nothing imported yet."
    ));

    if (!cs.length) {
      root.appendChild(h("div", { class: "empty" },
        h("p", "Your CRM is empty."),
        h("p", { class: "btn-row", style: "justify-content:center" },
          h("a", { class: "btn btn-primary", href: "#/import" }, "Import a CSV"),
          h("button", { class: "btn", onclick: function () { loadDemo(); } },
            "Load sample data")
        )
      ));
      return root;
    }

    var accs = accounts();
    var withEmail = cs.filter(function (c) { return c.email; }).length;
    var withPhone = cs.filter(function (c) { return c.phone || c.mobile; }).length;
    var noteCount = cs.reduce(function (n, c) { return n + c.notes.length; }, 0);

    root.appendChild(h("ul", { class: "stats" },
      stat(cs.length, "Contacts"),
      stat(accs.length, "Accounts"),
      stat(withEmail, "With email"),
      stat(withPhone, "With phone"),
      stat(noteCount, "Notes logged")
    ));

    // Status breakdown
    var byStatus = {};
    cs.forEach(function (c) {
      var s = c.status || "New";
      byStatus[s] = (byStatus[s] || 0) + 1;
    });
    var statusKeys = Object.keys(byStatus).sort(function (a, b) {
      return byStatus[b] - byStatus[a];
    });

    var cards = h("div", { class: "card-grid" });

    cards.appendChild(h("section", { class: "card" },
      h("h2", { style: "margin-top:0" }, "By status"),
      h("table", null,
        h("tbody", null, statusKeys.map(function (s) {
          return h("tr", null,
            h("td", null, h("a", {
              href: "#/contacts",
              onclick: function () { listState.status = s; listState.page = 1; }
            }, s)),
            h("td", { class: "nowrap" }, byStatus[s].toLocaleString()),
            h("td", { class: "muted nowrap" },
              Math.round((byStatus[s] / cs.length) * 100) + "%")
          );
        }))
      )
    ));

    cards.appendChild(h("section", { class: "card" },
      h("h2", { style: "margin-top:0" }, "Top accounts"),
      accs.length
        ? h("table", null, h("tbody", null, accs.slice(0, 8).map(function (a) {
            return h("tr", null,
              h("td", null, h("a", {
                href: "#/accounts/" + encodeURIComponent(a.name)
              }, a.name)),
              h("td", { class: "nowrap" }, a.contacts.length + " contact" +
                (a.contacts.length === 1 ? "" : "s"))
            );
          })))
        : h("p", { class: "muted" }, "No company names in your data yet.")
    ));

    var recent = cs.slice().sort(function (a, b) {
      return (b.updatedAt || "").localeCompare(a.updatedAt || "");
    }).slice(0, 8);

    cards.appendChild(h("section", { class: "card" },
      h("h2", { style: "margin-top:0" }, "Recently updated"),
      h("ul", { class: "timeline" }, recent.map(function (c) {
        return h("li", null,
          h("time", { datetime: c.updatedAt }, fmtDate(c.updatedAt)),
          h("p", null,
            h("a", { href: "#/contacts/" + encodeURIComponent(c.id) },
              displayName(c)),
            c.account ? " — " + c.account : ""
          )
        );
      }))
    ));

    var tags = allTags();
    if (tags.length) {
      cards.appendChild(h("section", { class: "card" },
        h("h2", { style: "margin-top:0" }, "Tags"),
        h("p", null, tags.slice(0, 25).map(function (t) {
          return h("a", {
            class: "chip", href: "#/contacts",
            onclick: function () { listState.tag = t; listState.page = 1; }
          }, t);
        }))
      ));
    }

    root.appendChild(cards);
    return root;
  }

  function stat(n, label) {
    return h("li", { class: "stat" },
      h("span", { class: "n" }, Number(n).toLocaleString()),
      h("span", { class: "k" }, label)
    );
  }

  /* ======================================================================
     6b. Contacts list
     ====================================================================== */

  var listState = {
    q: "", status: "", tag: "", account: "",
    sort: "lastName", dir: 1, page: 1, perPage: 25,
    selected: {}
  };

  function filteredContacts() {
    var q = listState.q.trim().toLowerCase();
    var terms = q ? q.split(/\s+/) : [];

    var out = store.contacts.filter(function (c) {
      if (listState.status && (c.status || "New") !== listState.status) return false;
      if (listState.tag && c.tags.indexOf(listState.tag) === -1) return false;
      if (listState.account &&
          (c.account || "").toLowerCase() !== listState.account.toLowerCase()) {
        return false;
      }
      if (!terms.length) return true;
      var hay = haystack(c);
      return terms.every(function (t) { return hay.indexOf(t) !== -1; });
    });

    var key = listState.sort, dir = listState.dir;
    out.sort(function (a, b) {
      var av, bv;
      if (key === "lastName") {
        av = (a.lastName + " " + a.firstName).trim().toLowerCase() || displayName(a).toLowerCase();
        bv = (b.lastName + " " + b.firstName).trim().toLowerCase() || displayName(b).toLowerCase();
      } else if (key === "updatedAt") {
        av = a.updatedAt || ""; bv = b.updatedAt || "";
      } else {
        av = String(a[key] || "").toLowerCase();
        bv = String(b[key] || "").toLowerCase();
      }
      // Blanks always sort last, whichever direction we're going.
      if (av === "" && bv !== "") return 1;
      if (bv === "" && av !== "") return -1;
      return av < bv ? -dir : av > bv ? dir : 0;
    });

    return out;
  }

  function viewContacts() {
    var root = page("Contacts");
    var all = filteredContacts();

    root.appendChild(h("div", { class: "page-head" },
      h("div", null,
        h("h1", "Contacts"),
        h("p", { class: "subtitle" },
          store.contacts.length
            ? all.length.toLocaleString() + " of " +
              store.contacts.length.toLocaleString() + " shown"
            : "No contacts yet."
        )
      ),
      h("div", { class: "btn-row" },
        h("a", { class: "btn", href: "#/contacts/new" }, "New contact"),
        h("button", {
          class: "btn",
          onclick: function () { exportContacts(all, "contacts"); },
          disabled: !all.length
        }, "Export view"),
        h("a", { class: "btn btn-primary", href: "#/import" }, "Import CSV")
      )
    ));

    if (!store.contacts.length) {
      root.appendChild(h("div", { class: "empty" },
        h("p", "Import your CSV to fill this list."),
        h("p", null, h("a", { class: "btn btn-primary", href: "#/import" },
          "Go to import"))
      ));
      return root;
    }

    /* --- toolbar --- */
    var search = h("input", {
      type: "search", value: listState.q, class: "grow",
      placeholder: "Search every field…", "aria-label": "Search contacts",
      oninput: debounce(function (e) {
        listState.q = e.target.value;
        listState.page = 1;
        render();
        var box = $("#main input[type=search]");
        if (box) {
          box.focus();
          box.setSelectionRange(box.value.length, box.value.length);
        }
      }, 220)
    });

    var statusSel = h("select", {
      "aria-label": "Filter by status",
      onchange: function (e) {
        listState.status = e.target.value; listState.page = 1; render();
      }
    }, [h("option", { value: "" }, "All statuses")].concat(
      uniqueStatuses().map(function (s) {
        return h("option", { value: s, selected: listState.status === s }, s);
      })
    ));

    var tagSel = h("select", {
      "aria-label": "Filter by tag",
      onchange: function (e) {
        listState.tag = e.target.value; listState.page = 1; render();
      }
    }, [h("option", { value: "" }, "All tags")].concat(
      allTags().map(function (t) {
        return h("option", { value: t, selected: listState.tag === t }, t);
      })
    ));

    var perSel = h("select", {
      "aria-label": "Rows per page",
      onchange: function (e) {
        listState.perPage = Number(e.target.value); listState.page = 1; render();
      }
    }, [25, 50, 100, 500].map(function (n) {
      return h("option", { value: n, selected: listState.perPage === n }, n + " / page");
    }));

    var toolbar = h("div", { class: "toolbar" }, search, statusSel, tagSel, perSel);

    if (listState.account) {
      toolbar.appendChild(h("button", {
        class: "btn-link",
        onclick: function () { listState.account = ""; render(); }
      }, "Clear account filter: " + listState.account));
    }
    if (listState.q || listState.status || listState.tag) {
      toolbar.appendChild(h("button", {
        class: "btn-link",
        onclick: function () {
          listState.q = listState.status = listState.tag = "";
          listState.page = 1; render();
        }
      }, "Reset filters"));
    }
    root.appendChild(toolbar);

    /* --- bulk action bar --- */
    var selectedIds = Object.keys(listState.selected).filter(function (id) {
      return listState.selected[id] && getContact(id);
    });

    if (selectedIds.length) {
      root.appendChild(h("div", { class: "selection-bar" },
        h("strong", selectedIds.length + " selected"),
        h("button", {
          class: "btn",
          onclick: function () {
            exportContacts(selectedIds.map(getContact), "contacts-selected");
          }
        }, "Export"),
        h("button", {
          class: "btn",
          onclick: function () {
            var t = prompt("Add a tag to " + selectedIds.length + " contact(s):");
            if (!t || !t.trim()) return;
            selectedIds.forEach(function (id) {
              var c = getContact(id);
              if (c.tags.indexOf(t.trim()) === -1) c.tags.push(t.trim());
              touch(c); invalidate(c);
            });
            save(); toast("Tag added."); render();
          }
        }, "Add tag"),
        h("button", {
          class: "btn",
          onclick: function () {
            var s = prompt(
              "Set status for " + selectedIds.length +
              " contact(s).\nOne of: " + STATUSES.join(", "), "Contacted"
            );
            if (!s || !s.trim()) return;
            selectedIds.forEach(function (id) {
              var c = getContact(id);
              c.status = normaliseStatus(s); touch(c); invalidate(c);
            });
            save(); toast("Status updated."); render();
          }
        }, "Set status"),
        h("button", {
          class: "btn btn-danger",
          onclick: function () {
            if (!confirm("Delete " + selectedIds.length +
                " contact(s)? This cannot be undone.")) return;
            store.contacts = store.contacts.filter(function (c) {
              return selectedIds.indexOf(c.id) === -1;
            });
            listState.selected = {};
            save(); toast(selectedIds.length + " contact(s) deleted."); render();
          }
        }, "Delete"),
        h("button", {
          class: "btn-link",
          onclick: function () { listState.selected = {}; render(); }
        }, "Clear selection")
      ));
    }

    /* --- table --- */
    var pages = Math.max(1, Math.ceil(all.length / listState.perPage));
    if (listState.page > pages) listState.page = pages;
    var start = (listState.page - 1) * listState.perPage;
    var rows = all.slice(start, start + listState.perPage);

    var allOnPageSelected = rows.length > 0 && rows.every(function (c) {
      return listState.selected[c.id];
    });

    var table = h("table", null,
      h("thead", null,
        h("tr", null,
          h("th", { class: "col-check" },
            h("input", {
              type: "checkbox", checked: allOnPageSelected,
              "aria-label": "Select all rows on this page",
              onchange: function (e) {
                rows.forEach(function (c) {
                  listState.selected[c.id] = e.target.checked;
                });
                render();
              }
            })
          ),
          sortableTh("Name", "lastName"),
          sortableTh("Job title", "title"),
          sortableTh("Account", "account"),
          sortableTh("Email", "email"),
          h("th", "Phone"),
          sortableTh("Status", "status"),
          h("th", "Tags")
        )
      ),
      h("tbody", null, rows.map(function (c) {
        return h("tr", null,
          h("td", null, h("input", {
            type: "checkbox",
            checked: !!listState.selected[c.id],
            "aria-label": "Select " + displayName(c),
            onchange: function (e) {
              listState.selected[c.id] = e.target.checked;
              render();
            }
          })),
          h("td", null, h("a", {
            href: "#/contacts/" + encodeURIComponent(c.id)
          }, displayName(c))),
          h("td", null, c.title),
          h("td", null, c.account
            ? h("a", { href: "#/accounts/" + encodeURIComponent(c.account) },
                c.account)
            : ""),
          h("td", null, c.email
            ? h("a", { href: "mailto:" + c.email }, c.email) : ""),
          h("td", { class: "nowrap" }, telLink(c.phone || c.mobile)),
          h("td", null, c.status
            ? h("span", { class: "pill", "data-status": c.status }, c.status)
            : ""),
          h("td", null, c.tags.map(function (t) {
            return h("span", { class: "chip" }, t);
          }))
        );
      }))
    );

    if (!rows.length) {
      root.appendChild(h("div", { class: "empty" },
        "No contacts match those filters."));
    } else {
      root.appendChild(h("div", { class: "table-wrap" }, table));
    }

    if (pages > 1) {
      root.appendChild(h("nav", { class: "pagination", "aria-label": "Pagination" },
        h("button", {
          class: "btn", disabled: listState.page <= 1,
          onclick: function () { listState.page--; render(); scrollTop(); }
        }, "← Previous"),
        h("span", null, "Page " + listState.page + " of " + pages),
        h("button", {
          class: "btn", disabled: listState.page >= pages,
          onclick: function () { listState.page++; render(); scrollTop(); }
        }, "Next →")
      ));
    }

    return root;
  }

  function scrollTop() {
    window.scrollTo(0, 0);
  }

  function uniqueStatuses() {
    var set = {};
    STATUSES.forEach(function (s) { set[s] = true; });
    store.contacts.forEach(function (c) { if (c.status) set[c.status] = true; });
    return Object.keys(set);
  }

  function sortableTh(label, key) {
    var active = listState.sort === key;
    var arrow = active ? (listState.dir === 1 ? " ▲" : " ▼") : "";
    return h("th", {
      class: "sortable",
      "aria-sort": active ? (listState.dir === 1 ? "ascending" : "descending") : "none"
    }, h("button", {
      onclick: function () {
        if (listState.sort === key) listState.dir *= -1;
        else { listState.sort = key; listState.dir = 1; }
        render();
      }
    }, label + arrow));
  }

  function telLink(num) {
    if (!num) return "";
    return h("a", { href: "tel:" + String(num).replace(/[^\d+]/g, "") }, num);
  }

  /* ======================================================================
     6c. Contact detail
     ====================================================================== */

  function viewContact(id) {
    var c = getContact(id);
    if (!c) return viewNotFound("contact " + id);

    var root = page(displayName(c));

    root.appendChild(h("p", { class: "crumb" },
      h("a", { href: "#/contacts" }, "← All contacts")));

    root.appendChild(h("div", { class: "page-head" },
      h("div", null,
        h("h1", displayName(c)),
        h("p", { class: "subtitle" },
          [c.title, c.account].filter(Boolean).join(" · ") || " "
        ),
        c.status ? h("span", { class: "pill", "data-status": c.status }, c.status) : null,
        c.tags.map(function (t) { return h("span", { class: "chip" }, t); })
      ),
      h("div", { class: "btn-row" },
        h("a", {
          class: "btn btn-primary",
          href: "#/contacts/" + encodeURIComponent(c.id) + "/edit"
        }, "Edit"),
        h("button", {
          class: "btn",
          onclick: function () { exportContacts([c], "contact"); }
        }, "Export"),
        h("button", {
          class: "btn btn-danger",
          onclick: function () {
            if (!confirm("Delete " + displayName(c) + "? This cannot be undone.")) return;
            store.contacts = store.contacts.filter(function (x) { return x.id !== c.id; });
            save(); toast("Contact deleted."); go("/contacts");
          }
        }, "Delete")
      )
    ));

    var grid = h("div", { class: "detail-grid" });

    grid.appendChild(h("section", { class: "card" },
      h("h2", { style: "margin-top:0" }, "Contact"),
      h("dl", { class: "fields" },
        row("Email", c.email ? h("a", { href: "mailto:" + c.email }, c.email) : ""),
        row("Work phone", telLink(c.phone)),
        row("Mobile", telLink(c.mobile)),
        row("Website", c.website ? h("a", {
          href: /^https?:/i.test(c.website) ? c.website : "https://" + c.website,
          rel: "noopener noreferrer", target: "_blank"
        }, c.website) : ""),
        row("Job title", c.title),
        row("Department", c.department),
        row("Account", c.account
          ? h("a", { href: "#/accounts/" + encodeURIComponent(c.account) }, c.account)
          : ""),
        row("Lead source", c.source)
      )
    ));

    var addr = [c.street, c.city, c.state, c.postalCode, c.country].filter(Boolean);
    grid.appendChild(h("section", { class: "card" },
      h("h2", { style: "margin-top:0" }, "Address & record"),
      h("dl", { class: "fields" },
        row("Street", c.street),
        row("City", c.city),
        row("State / region", c.state),
        row("Postal code", c.postalCode),
        row("Country", c.country),
        row("Map", addr.length
          ? h("a", {
              href: "https://www.openstreetmap.org/search?query=" +
                encodeURIComponent(addr.join(", ")),
              rel: "noopener noreferrer", target: "_blank"
            }, "Look up address")
          : ""),
        row("Created", fmtDay(c.createdAt)),
        row("Last updated", fmtDate(c.updatedAt))
      )
    ));

    root.appendChild(grid);

    if (c.description) {
      root.appendChild(h("section", { class: "card", style: "margin-bottom:1rem" },
        h("h2", { style: "margin-top:0" }, "Description"),
        h("p", { style: "white-space:pre-wrap;margin:0" }, c.description)
      ));
    }

    var customKeys = Object.keys(c.custom).filter(function (k) {
      return String(c.custom[k]).trim() !== "";
    });
    if (customKeys.length) {
      root.appendChild(h("section", { class: "card", style: "margin-bottom:1rem" },
        h("h2", { style: "margin-top:0" }, "Other fields from your CSV"),
        h("dl", { class: "fields" }, customKeys.map(function (k) {
          return row(k, c.custom[k]);
        }))
      ));
    }

    /* --- notes / activity --- */
    var noteBox = h("textarea", {
      placeholder: "Log a call, a meeting, or anything worth remembering…",
      "aria-label": "New note"
    });

    function addNote() {
      var text = noteBox.value.trim();
      if (!text) return;
      c.notes.unshift({ id: uid(), ts: new Date().toISOString(), text: text });
      touch(c); invalidate(c); save();
      noteBox.value = "";
      toast("Note added.");
      render();
    }

    root.appendChild(h("section", { class: "card" },
      h("h2", { style: "margin-top:0" }, "Activity & notes"),
      noteBox,
      h("p", { class: "btn-row" },
        h("button", { class: "btn btn-primary", onclick: addNote }, "Add note")),
      c.notes.length
        ? h("ul", { class: "timeline" }, c.notes.map(function (n) {
            return h("li", null,
              h("time", { datetime: n.ts }, fmtDate(n.ts)),
              h("p", null, n.text),
              h("button", {
                class: "btn-link",
                onclick: function () {
                  if (!confirm("Delete this note?")) return;
                  c.notes = c.notes.filter(function (x) { return x.id !== n.id; });
                  touch(c); invalidate(c); save(); render();
                }
              }, "Delete")
            );
          }))
        : h("p", { class: "muted" }, "No notes yet.")
    ));

    return root;
  }

  function row(label, value) {
    if (value === "" || value === null || value === undefined) return null;
    return h("div", null, h("dt", label), h("dd", null, value));
  }

  /* ======================================================================
     6d. Contact create / edit
     ====================================================================== */

  function viewContactForm(id) {
    var isNew = !id;
    var existing = isNew ? null : getContact(id);
    if (!isNew && !existing) return viewNotFound("contact " + id);

    var c = existing || blankContact();
    var root = page(isNew ? "New contact" : "Edit " + displayName(c));

    root.appendChild(h("p", { class: "crumb" },
      h("a", {
        href: isNew ? "#/contacts" : "#/contacts/" + encodeURIComponent(c.id)
      }, "← Cancel")
    ));
    root.appendChild(h("h1", isNew ? "New contact" : "Edit contact"));

    var inputs = {};

    function textField(key, label, type) {
      var el = h("input", {
        type: type || "text", id: "f-" + key, value: c[key] || ""
      });
      inputs[key] = el;
      return h("div", { class: "field" },
        h("label", { htmlFor: "f-" + key }, label), el);
    }

    var statusSel = h("select", { id: "f-status" },
      uniqueStatuses().map(function (s) {
        return h("option", { value: s, selected: (c.status || "New") === s }, s);
      })
    );
    inputs.status = statusSel;

    var tagsInput = h("input", {
      type: "text", id: "f-tags", value: c.tags.join(", "),
      placeholder: "vip, newsletter, london"
    });

    var descInput = h("textarea", { id: "f-description" });
    descInput.value = c.description || "";
    inputs.description = descInput;

    var form = h("form", {
      onsubmit: function (e) {
        e.preventDefault();
        Object.keys(inputs).forEach(function (k) {
          c[k] = inputs[k].value.trim();
        });
        c.tags = splitTags(tagsInput.value);
        Object.keys(customInputs).forEach(function (k) {
          var v = customInputs[k].value.trim();
          if (v) c.custom[k] = v; else delete c.custom[k];
        });

        if (!c.firstName && !c.lastName && !c.email && !c.account) {
          toast("Give the contact at least a name, an email, or an account.");
          return;
        }

        touch(c); invalidate(c);
        if (isNew) store.contacts.push(c);
        if (save()) toast(isNew ? "Contact created." : "Changes saved.");
        go("/contacts/" + encodeURIComponent(c.id));
      }
    });

    form.appendChild(h("fieldset", null,
      h("legend", "Name"),
      h("div", { class: "form-grid" },
        textField("salutation", "Salutation"),
        textField("firstName", "First name"),
        textField("lastName", "Last name"),
        textField("title", "Job title"),
        textField("account", "Account / company"),
        textField("department", "Department")
      )
    ));

    form.appendChild(h("fieldset", null,
      h("legend", "Reaching them"),
      h("div", { class: "form-grid" },
        textField("email", "Email", "email"),
        textField("phone", "Work phone", "tel"),
        textField("mobile", "Mobile", "tel"),
        textField("website", "Website", "url")
      )
    ));

    form.appendChild(h("fieldset", null,
      h("legend", "Address"),
      h("div", { class: "form-grid" },
        textField("street", "Street"),
        textField("city", "City"),
        textField("state", "State / region"),
        textField("postalCode", "Postal code"),
        textField("country", "Country")
      )
    ));

    var customInputs = {};
    var customKeys = customColumns();
    if (customKeys.length) {
      form.appendChild(h("fieldset", null,
        h("legend", "Fields from your CSV"),
        h("div", { class: "form-grid" }, customKeys.map(function (k) {
          var el = h("input", {
            type: "text", id: "cf-" + k, value: c.custom[k] || ""
          });
          customInputs[k] = el;
          return h("div", { class: "field" },
            h("label", { htmlFor: "cf-" + k }, k), el);
        }))
      ));
    }

    form.appendChild(h("fieldset", null,
      h("legend", "CRM"),
      h("div", { class: "form-grid" },
        h("div", { class: "field" },
          h("label", { htmlFor: "f-status" }, "Status"), statusSel),
        h("div", { class: "field" },
          h("label", { htmlFor: "f-tags" }, "Tags"), tagsInput,
          h("p", { class: "hint" }, "Separate tags with commas.")),
        textField("source", "Lead source")
      ),
      h("div", { class: "field" },
        h("label", { htmlFor: "f-description" }, "Description"), descInput)
    ));

    form.appendChild(h("p", { class: "btn-row" },
      h("button", { class: "btn btn-primary", type: "submit" },
        isNew ? "Create contact" : "Save changes"),
      h("a", {
        class: "btn",
        href: isNew ? "#/contacts" : "#/contacts/" + encodeURIComponent(c.id)
      }, "Cancel")
    ));

    root.appendChild(form);
    return root;
  }

  /* ======================================================================
     6e. Accounts
     ====================================================================== */

  function viewAccounts() {
    var root = page("Accounts");
    var accs = accounts();

    root.appendChild(h("div", { class: "page-head" },
      h("div", null,
        h("h1", "Accounts"),
        h("p", { class: "subtitle" },
          "Grouped from the company name on each contact — " +
          accs.length.toLocaleString() + " account" +
          (accs.length === 1 ? "" : "s") + ".")
      ),
      h("div", { class: "btn-row" },
        h("button", {
          class: "btn", disabled: !accs.length,
          onclick: function () { exportAccounts(accs); }
        }, "Export accounts")
      )
    ));

    if (!accs.length) {
      root.appendChild(h("div", { class: "empty" },
        "No account names found. Map a company column when you import, or " +
        "fill in “Account / company” on a contact."
      ));
      return root;
    }

    root.appendChild(h("div", { class: "table-wrap" },
      h("table", null,
        h("thead", null, h("tr", null,
          h("th", "Account"),
          h("th", "Contacts"),
          h("th", "Location"),
          h("th", "Email domain"),
          h("th", "Website")
        )),
        h("tbody", null, accs.map(function (a) {
          return h("tr", null,
            h("td", null, h("a", {
              href: "#/accounts/" + encodeURIComponent(a.name)
            }, a.name)),
            h("td", { class: "nowrap" }, String(a.contacts.length)),
            h("td", null, [a.city, a.country].filter(Boolean).join(", ")),
            h("td", null, a.domain),
            h("td", null, a.website)
          );
        }))
      )
    ));

    return root;
  }

  function viewAccount(name) {
    var acc = accounts().filter(function (a) {
      return a.name.toLowerCase() === String(name).toLowerCase();
    })[0];
    if (!acc) return viewNotFound("account " + name);

    var root = page(acc.name);

    root.appendChild(h("p", { class: "crumb" },
      h("a", { href: "#/accounts" }, "← All accounts")));

    root.appendChild(h("div", { class: "page-head" },
      h("div", null,
        h("h1", acc.name),
        h("p", { class: "subtitle" },
          acc.contacts.length + " contact" +
          (acc.contacts.length === 1 ? "" : "s") +
          ([acc.city, acc.country].filter(Boolean).length
            ? " · " + [acc.city, acc.country].filter(Boolean).join(", ")
            : ""))
      ),
      h("div", { class: "btn-row" },
        h("button", {
          class: "btn",
          onclick: function () {
            listState.account = acc.name;
            listState.q = ""; listState.page = 1;
            go("/contacts");
          }
        }, "Open in Contacts"),
        h("button", {
          class: "btn",
          onclick: function () {
            exportContacts(acc.contacts, "account-" + slug(acc.name));
          }
        }, "Export contacts")
      )
    ));

    var emails = acc.contacts.map(function (c) { return c.email; }).filter(Boolean);
    if (emails.length) {
      root.appendChild(h("p", null,
        h("a", { class: "btn", href: "mailto:" + emails.join(",") },
          "Email all " + emails.length + " contact" + (emails.length === 1 ? "" : "s"))
      ));
    }

    root.appendChild(h("div", { class: "table-wrap" },
      h("table", null,
        h("thead", null, h("tr", null,
          h("th", "Name"), h("th", "Job title"), h("th", "Email"),
          h("th", "Phone"), h("th", "Status")
        )),
        h("tbody", null, acc.contacts.slice().sort(function (a, b) {
          return displayName(a).localeCompare(displayName(b));
        }).map(function (c) {
          return h("tr", null,
            h("td", null, h("a", {
              href: "#/contacts/" + encodeURIComponent(c.id)
            }, displayName(c))),
            h("td", null, c.title),
            h("td", null, c.email
              ? h("a", { href: "mailto:" + c.email }, c.email) : ""),
            h("td", { class: "nowrap" }, telLink(c.phone || c.mobile)),
            h("td", null, c.status
              ? h("span", { class: "pill", "data-status": c.status }, c.status)
              : "")
          );
        }))
      )
    ));

    return root;
  }

  function slug(s) {
    return String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "").slice(0, 40) || "export";
  }

  /* ======================================================================
     6f. Import & data
     ====================================================================== */

  // Parsed-but-not-yet-imported CSV lives here between renders.
  var pending = null; // { name, headers, rows, mapping[], mode, dedupe }

  function viewImport() {
    var root = page("Import & data");

    root.appendChild(h("h1", "Import & data"));
    root.appendChild(h("p", { class: "subtitle" },
      "Load a CSV of contacts. The file is read in this browser — nothing is " +
      "uploaded anywhere."));

    root.appendChild(pending ? mappingUI() : dropzoneUI());

    /* --- data management --- */
    root.appendChild(h("h2", "Your data"));
    root.appendChild(h("div", { class: "card" },
      h("p", null,
        store.contacts.length
          ? store.contacts.length.toLocaleString() + " contact" +
            (store.contacts.length === 1 ? "" : "s") + " stored" +
            (store.meta.source ? " (last import: " + store.meta.source + ", " +
              fmtDay(store.meta.importedAt) + ")" : "") + "."
          : "No contacts stored yet."
      ),
      h("div", { class: "btn-row" },
        h("button", {
          class: "btn", disabled: !store.contacts.length,
          onclick: function () {
            exportContacts(store.contacts, "mini-crm-backup");
          }
        }, "Export everything (CSV)"),
        h("button", {
          class: "btn", disabled: !store.contacts.length,
          onclick: function () {
            download("mini-crm-backup-" + new Date().toISOString().slice(0, 10) +
              ".json", JSON.stringify(store, null, 2), "application/json");
            toast("JSON backup downloaded.");
          }
        }, "Export backup (JSON, includes notes)"),
        h("button", {
          class: "btn",
          onclick: function () { loadDemo(); }
        }, "Load sample data"),
        h("button", {
          class: "btn btn-danger", disabled: !store.contacts.length,
          onclick: function () {
            if (!confirm("Delete all " + store.contacts.length +
                " contacts and their notes? Export a backup first if you " +
                "might want them back.")) return;
            store.contacts = [];
            store.meta = { importedAt: "", source: "", customColumns: [] };
            listState.selected = {};
            save(); toast("All data cleared."); render();
          }
        }, "Clear all data")
      ),
      h("p", { class: "hint" },
        "The CSV export contains every field including your custom columns; " +
        "the JSON backup also keeps notes and timestamps.")
    ));

    root.appendChild(h("h2", "What the importer understands"));
    root.appendChild(h("div", { class: "card" },
      h("p", null,
        "Commas, semicolons or tabs; quoted fields containing commas or line ",
        "breaks; and a byte-order mark from Excel. Column headers are matched ",
        "automatically — for example ",
        codeList([
          "First Name", "Given name", "E-mail", "Mobile", "Company",
          "Job Title", "Mailing City", "Tags"
        ]),
        " — and anything unrecognised is kept as a custom field rather than ",
        "dropped. A single ", h("code", "Name"), " column is split into first ",
        "and last names, including the ", h("code", "Surname, First"),
        " convention. You can override every guess before importing."
      )
    ));

    return root;
  }

  function codeList(items) {
    var out = [];
    items.forEach(function (it, i) {
      out.push(h("code", it));
      if (i < items.length - 1) out.push(", ");
    });
    return out;
  }

  function dropzoneUI() {
    var input = h("input", {
      type: "file", accept: ".csv,.tsv,.txt,text/csv,text/plain",
      id: "csv-file",
      onchange: function (e) {
        if (e.target.files && e.target.files[0]) readFile(e.target.files[0]);
      }
    });

    var zone = h("div", { class: "dropzone" },
      h("p", h("strong", "Drop your contacts CSV here")),
      h("p", { class: "muted" }, "or choose a file"),
      h("p", null, input),
      h("p", { class: "hint" },
        "Nothing is uploaded — the file is read locally by this page.")
    );

    ["dragenter", "dragover"].forEach(function (ev) {
      zone.addEventListener(ev, function (e) {
        e.preventDefault(); zone.classList.add("over");
      });
    });
    ["dragleave", "drop"].forEach(function (ev) {
      zone.addEventListener(ev, function (e) {
        e.preventDefault(); zone.classList.remove("over");
      });
    });
    zone.addEventListener("drop", function (e) {
      var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) readFile(f);
    });

    return zone;
  }

  function readFile(file) {
    var reader = new FileReader();
    reader.onerror = function () { toast("Could not read that file."); };
    reader.onload = function () {
      var rows;
      try {
        rows = parseCSV(String(reader.result));
      } catch (e) {
        console.error(e);
        toast("That file could not be parsed as CSV.");
        return;
      }
      if (rows.length < 2) {
        toast("That file needs a header row and at least one contact.");
        return;
      }

      var headers = rows[0].map(function (hd, i) {
        return hd || "Column " + (i + 1);
      });
      var taken = {};
      var mapping = headers.map(function (hd) {
        var key = guessField(hd, taken);
        if (key) taken[key] = true;
        return key;
      });

      pending = {
        name: file.name,
        headers: headers,
        rows: rows.slice(1),
        mapping: mapping,
        mode: store.contacts.length ? "append" : "replace",
        dedupe: true
      };
      render();
      var head = $("#main h2");
      if (head) head.scrollIntoView({ block: "start" });
    };
    reader.readAsText(file);
  }

  function mappingUI() {
    var wrap = h("section");

    var mapped = pending.mapping.filter(Boolean).length;
    wrap.appendChild(h("div", { class: "notice" },
      h("p", { style: "margin:0" },
        h("strong", pending.name), " — ",
        pending.rows.length.toLocaleString() + " row" +
        (pending.rows.length === 1 ? "" : "s") + ", " +
        pending.headers.length + " column" +
        (pending.headers.length === 1 ? "" : "s") + ", " +
        mapped + " matched automatically. Check the mapping below, then import."
      )
    ));

    wrap.appendChild(h("h2", "Column mapping"));

    var options = [{ value: "", label: "Keep as custom field" }]
      .concat(FIELDS.map(function (f) {
        return { value: f.key, label: f.label };
      }))
      .concat([{ value: "__ignore", label: "Ignore this column" }]);

    wrap.appendChild(h("div", { class: "table-wrap" },
      h("table", null,
        h("thead", null, h("tr", null,
          h("th", "CSV column"),
          h("th", "Sample value"),
          h("th", "Import as")
        )),
        h("tbody", null, pending.headers.map(function (hd, i) {
          var sample = "";
          for (var r = 0; r < pending.rows.length && r < 20; r++) {
            if (pending.rows[r][i]) { sample = pending.rows[r][i]; break; }
          }
          return h("tr", { class: "map-row" },
            h("td", null, h("strong", hd)),
            h("td", { class: "muted" }, sample.slice(0, 60)),
            h("td", null, h("select", {
              "aria-label": "Import column " + hd + " as",
              onchange: function (e) {
                pending.mapping[i] = e.target.value;
                render();
              }
            }, options.map(function (o) {
              return h("option", {
                value: o.value,
                selected: (pending.mapping[i] || "") === o.value
              }, o.label);
            })))
          );
        }))
      )
    ));

    var dupes = pending.mapping.filter(function (m) { return m && m !== "__ignore"; });
    var seen = {}, clashes = [];
    dupes.forEach(function (m) {
      if (seen[m] && clashes.indexOf(m) === -1) clashes.push(m);
      seen[m] = true;
    });
    if (clashes.length) {
      wrap.appendChild(h("p", { class: "notice" },
        "Heads up: " + clashes.map(function (k) {
          return FIELD_BY_KEY[k].label;
        }).join(", ") + " is mapped more than once. Later columns will " +
        "overwrite earlier ones."));
    }

    /* --- preview --- */
    wrap.appendChild(h("h2", "Preview"));
    wrap.appendChild(h("div", { class: "table-wrap" },
      h("table", { class: "preview-table" },
        h("caption", "First " + Math.min(5, pending.rows.length) +
          " rows as they will be imported"),
        h("thead", null, h("tr", null,
          ["Name", "Job title", "Account", "Email", "Phone", "Custom fields"]
            .map(function (t) { return h("th", t); })
        )),
        h("tbody", null, pending.rows.slice(0, 5).map(function (r) {
          var c = rowToContact(r);
          return h("tr", null,
            h("td", null, displayName(c)),
            h("td", null, c.title),
            h("td", null, c.account),
            h("td", null, c.email),
            h("td", null, c.phone || c.mobile),
            h("td", { class: "muted" },
              Object.keys(c.custom).length
                ? String(Object.keys(c.custom).length)
                : "—")
          );
        }))
      )
    ));

    /* --- options --- */
    var replaceRadio = h("input", {
      type: "radio", name: "mode", id: "mode-replace", value: "replace",
      checked: pending.mode === "replace",
      onchange: function () { pending.mode = "replace"; }
    });
    var appendRadio = h("input", {
      type: "radio", name: "mode", id: "mode-append", value: "append",
      checked: pending.mode === "append",
      onchange: function () { pending.mode = "append"; }
    });
    var dedupeBox = h("input", {
      type: "checkbox", id: "dedupe", checked: pending.dedupe,
      onchange: function (e) { pending.dedupe = e.target.checked; }
    });

    wrap.appendChild(h("h2", "Import options"));
    wrap.appendChild(h("div", { class: "card" },
      h("p", null,
        replaceRadio, " ",
        h("label", {
          htmlFor: "mode-replace",
          style: "display:inline;font-weight:400;color:inherit"
        }, "Replace everything currently in the CRM")
      ),
      h("p", null,
        appendRadio, " ",
        h("label", {
          htmlFor: "mode-append",
          style: "display:inline;font-weight:400;color:inherit"
        }, "Add to the " + store.contacts.length.toLocaleString() +
           " contact(s) already stored")
      ),
      h("p", null,
        dedupeBox, " ",
        h("label", {
          htmlFor: "dedupe",
          style: "display:inline;font-weight:400;color:inherit"
        }, "Skip rows whose email already exists")
      ),
      h("p", { class: "btn-row" },
        h("button", { class: "btn btn-primary", onclick: doImport },
          "Import " + pending.rows.length.toLocaleString() + " row" +
          (pending.rows.length === 1 ? "" : "s")),
        h("button", {
          class: "btn",
          onclick: function () { pending = null; render(); }
        }, "Cancel")
      )
    ));

    return wrap;
  }

  function rowToContact(row) {
    var c = blankContact();
    var fullName = "";

    pending.mapping.forEach(function (key, i) {
      var raw = (row[i] || "").trim();
      if (!raw || key === "__ignore") return;

      if (key === "") {
        c.custom[pending.headers[i]] = raw;
      } else if (key === "fullName") {
        fullName = raw;
      } else if (key === "tags") {
        splitTags(raw).forEach(function (t) {
          if (c.tags.indexOf(t) === -1) c.tags.push(t);
        });
      } else if (key === "status") {
        c.status = normaliseStatus(raw);
      } else {
        c[key] = raw;
      }
    });

    // Only fall back to the combined name column if nothing better was mapped.
    if (fullName && !c.firstName && !c.lastName) {
      var parts = splitName(fullName);
      c.firstName = parts.firstName;
      c.lastName = parts.lastName;
    }

    return c;
  }

  function doImport() {
    var incoming = pending.rows.map(rowToContact).filter(function (c) {
      return c.firstName || c.lastName || c.email || c.account ||
        Object.keys(c.custom).length;
    });

    var base = pending.mode === "replace" ? [] : store.contacts.slice();
    var seen = {};
    base.forEach(function (c) {
      if (c.email) seen[c.email.toLowerCase()] = true;
    });

    var added = 0, skipped = 0;
    incoming.forEach(function (c) {
      var key = (c.email || "").toLowerCase();
      if (pending.dedupe && key && seen[key]) { skipped++; return; }
      if (key) seen[key] = true;
      base.push(c);
      added++;
    });

    store.contacts = base;
    store.meta = {
      importedAt: new Date().toISOString(),
      source: pending.name,
      customColumns: customColumns()
    };
    listState.selected = {};
    listState.page = 1;

    var name = pending.name;
    pending = null;

    if (save()) {
      toast(
        "Imported " + added.toLocaleString() + " contact" +
        (added === 1 ? "" : "s") + " from " + name +
        (skipped ? " — " + skipped + " duplicate(s) skipped." : ".")
      );
    }
    go("/contacts");
  }

  function exportContacts(list, basename) {
    if (!list.length) { toast("Nothing to export."); return; }

    var customs = {};
    list.forEach(function (c) {
      Object.keys(c.custom).forEach(function (k) { customs[k] = true; });
    });
    var customKeys = Object.keys(customs).sort();

    var header = STORED_FIELDS.map(function (k) {
      return FIELD_BY_KEY[k].label;
    }).concat(customKeys, ["Activity log", "Created", "Updated"]);

    var rows = [header].concat(list.map(function (c) {
      return STORED_FIELDS.map(function (k) {
        return k === "tags" ? c.tags.join(", ") : c[k] || "";
      }).concat(
        customKeys.map(function (k) { return c.custom[k] || ""; }),
        [
          c.notes.map(function (n) {
            return "[" + fmtDay(n.ts) + "] " + n.text;
          }).join("\n"),
          c.createdAt, c.updatedAt
        ]
      );
    }));

    download(
      (basename || "contacts") + "-" + new Date().toISOString().slice(0, 10) + ".csv",
      toCSV(rows)
    );
    toast("Exported " + list.length.toLocaleString() + " contact" +
      (list.length === 1 ? "" : "s") + ".");
  }

  function exportAccounts(accs) {
    var rows = [["Account", "Contacts", "City", "Country", "Email domain", "Website"]]
      .concat(accs.map(function (a) {
        return [a.name, a.contacts.length, a.city, a.country, a.domain, a.website];
      }));
    download(
      "accounts-" + new Date().toISOString().slice(0, 10) + ".csv",
      toCSV(rows)
    );
    toast("Exported " + accs.length + " account(s).");
  }

  /* ======================================================================
     Sample data
     ====================================================================== */

  var DEMO = [
    ["Ada", "Lovelace", "CTO", "Analytical Engines Ltd", "ada@analyticalengines.example", "+44 20 7946 0100", "London", "United Kingdom", "Customer", "vip,engineering"],
    ["Grace", "Hopper", "VP Engineering", "Analytical Engines Ltd", "grace@analyticalengines.example", "+44 20 7946 0111", "London", "United Kingdom", "Customer", "engineering"],
    ["Alan", "Turing", "Head of Research", "Bletchley Systems", "alan@bletchley.example", "+44 1908 640404", "Milton Keynes", "United Kingdom", "Qualified", "research"],
    ["Katherine", "Johnson", "Lead Analyst", "Orbit Dynamics", "katherine@orbitdynamics.example", "+1 757 555 0143", "Hampton", "United States", "Qualified", "vip"],
    ["Mary", "Jackson", "Programme Manager", "Orbit Dynamics", "mary@orbitdynamics.example", "+1 757 555 0188", "Hampton", "United States", "Contacted", ""],
    ["Hedy", "Lamarr", "Founder", "Frequency Labs", "hedy@frequencylabs.example", "+1 310 555 0166", "Los Angeles", "United States", "New", "inbound"],
    ["Claude", "Shannon", "Principal Scientist", "Frequency Labs", "claude@frequencylabs.example", "+1 310 555 0199", "Los Angeles", "United States", "Contacted", "research"],
    ["Radia", "Perlman", "Network Architect", "Spanning Tree Networks", "radia@spanningtree.example", "+1 617 555 0122", "Boston", "United States", "Customer", "engineering,vip"],
    ["Barbara", "Liskov", "Chief Architect", "Spanning Tree Networks", "barbara@spanningtree.example", "+1 617 555 0134", "Boston", "United States", "Customer", ""],
    ["Margaret", "Hamilton", "Director of Software", "Apollo Guidance Co", "margaret@apolloguidance.example", "+1 617 555 0177", "Cambridge", "United States", "Qualified", "vip"],
    ["Jean", "Bartik", "Operations Lead", "Apollo Guidance Co", "jean@apolloguidance.example", "", "Cambridge", "United States", "Inactive", ""],
    ["Annie", "Easley", "Systems Engineer", "Orbit Dynamics", "annie@orbitdynamics.example", "+1 216 555 0155", "Cleveland", "United States", "New", "inbound"]
  ];

  function loadDemo() {
    if (store.contacts.length &&
        !confirm("Replace the " + store.contacts.length +
          " contact(s) currently stored with 12 sample contacts?")) {
      return;
    }

    store.contacts = DEMO.map(function (r) {
      var c = blankContact();
      c.firstName = r[0]; c.lastName = r[1]; c.title = r[2]; c.account = r[3];
      c.email = r[4]; c.phone = r[5]; c.city = r[6]; c.country = r[7];
      c.status = r[8]; c.tags = splitTags(r[9]);
      return c;
    });

    store.contacts[0].notes = [{
      id: uid(), ts: new Date().toISOString(),
      text: "Intro call — wants a demo of the reporting module next week."
    }];

    store.meta = {
      importedAt: new Date().toISOString(),
      source: "sample data",
      customColumns: []
    };
    listState.selected = {};
    if (save()) toast("Sample data loaded.");
    go("/contacts");
  }

  /* ======================================================================
     Fallback view + boot
     ====================================================================== */

  function viewNotFound(what) {
    var root = page("Not found");
    root.appendChild(h("h1", "Not found"));
    root.appendChild(h("p", null, "Nothing here for ", h("code", String(what)), "."));
    root.appendChild(h("p", null,
      h("a", { class: "btn btn-primary", href: "#/dashboard" }, "Back to dashboard")));
    return root;
  }

  load();
  window.addEventListener("hashchange", function () {
    render();
    $("#main").focus();
  });
  render();
})();
