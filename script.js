
(() => {
"use strict";

/* =====================================================
   TRAVELVERSE - LOCATION BASED TRAVEL WEBSITE
   Nearby places: OpenStreetMap + Overpass API
===================================================== */

const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];
const app = $("#app");
if (!app) return;

const STORAGE = {
 theme: "tv-theme",
 favorites: "tv-favorites",
 expenses: "tv-expenses",
 packing: "tv-packing",
 chat: "tv-chat-v2",
 loc: "tv-loc",
 places: "tv-places"
};

// Pages that need the user's location. Location is asked only when
// the user opens one of these (not on the home page).
const LOCATION_ROUTES = ["explore", "quick", "dashboard", "ai"];
const currentRoute = () => location.hash.replace("#", "") || "home";

/* ================= STORAGE ================= */

function readStored(key, fallback) {
 try {
  const value = localStorage.getItem(key);
  return value === null ? fallback : JSON.parse(value);
 } catch {
  return fallback;
 }
}

function saveStored(key, value) {
 try {
  localStorage.setItem(key, JSON.stringify(value));
  return true;
 } catch {
  toast("Could not save data.");
  return false;
 }
}

function readTheme() {
 try {
  return localStorage.getItem(STORAGE.theme) || "violet";
 } catch {
  return "violet";
 }
}

/* ================= GLOBAL STATE ================= */

const defaultExpenses = [
 {name:"Food",amount:420},
 {name:"Local travel",amount:360},
 {name:"Other",amount:150}
];

const defaultPacking = [
 {name:"Water bottle",done:false},
 {name:"Power bank",done:true},
 {name:"Charger",done:false},
 {name:"Comfortable footwear",done:false},
 {name:"Personal essentials",done:false}
];

const defaultAnswers = () => ({
 hours:4,
 budget:1000,
 people:2,
 mode:"Auto",
 interests:["Temple"],
 returnTrip:true
});

const state = {
 theme: readTheme(),

 // Location
 location: null,
 locationName: "",
 locationStatus: "idle",
 locationRequested: false,
 locationError: "",
 placesError: "",
 places: [],
 loadingPlaces: false,
 locationRadius: 5000,

 // Explore
 // Favourites are stored as small objects, so they still show on the
 // dashboard after the location (and the loaded places) change.
 favorites: readStored(STORAGE.favorites, []),
 category: "All",
 search: "",
 sort: "distance",

 // Dashboard
 expenses: readStored(STORAGE.expenses, defaultExpenses),
 packing: readStored(STORAGE.packing, defaultPacking),

 // Chat
 chat: readStored(STORAGE.chat, [
  {
   who:"bot",
   text:"Hello! I'm your TravelVerse guide. Allow location access and ask me about nearby places, food, temples or a trip plan."
  }
 ]),

 tripsTab: "Upcoming",

 wizard: {
  step: 0,
  results: null,
  answers: defaultAnswers()
 },

 lastRoute: null
};

if (!Array.isArray(state.favorites)) state.favorites = [];
// Old versions saved only ids (strings); those can't be shown, so drop them.
state.favorites = state.favorites.filter(f => f && typeof f === "object" && f.id && f.name);
if (!Array.isArray(state.expenses)) state.expenses = defaultExpenses;
if (!Array.isArray(state.packing)) state.packing = defaultPacking;
if (!Array.isArray(state.chat)) state.chat = [];

/* ================= COMMON HELPERS ================= */

const escapeHTML = value =>
 String(value).replace(/[&<>"']/g, char => ({
  "&":"&amp;",
  "<":"&lt;",
  ">":"&gt;",
  '"':"&quot;",
  "'":"&#39;"
 }[char]));

const money = amount =>
 "₹" + Math.round(amount).toLocaleString("en-IN");

// Only allow normal web links (blocks javascript: and other schemes).
const safeUrl = url => /^https?:\/\//i.test(String(url || "").trim()) ? String(url).trim() : "";

const isSaved = id => state.favorites.some(f => f.id === id);

function minutesLabel(total) {
 const m = Math.round(total);
 if (m < 60) return m + " min";
 const h = Math.floor(m / 60);
 const rest = m % 60;
 return rest ? `${h} hr ${rest} min` : `${h} hr`;
}

function directionsUrl(lat, lon) {
 return `https://www.google.com/maps/dir/?api=1&destination=${lat},${lon}`;
}

function toast(message) {
 const el = $("#toast");
 if (!el) return;

 el.textContent = message;
 el.classList.add("show");

 clearTimeout(toast.timer);
 toast.timer = setTimeout(() => {
  el.classList.remove("show");
 }, 2500);
}

// Broken images get a class; the CSS then shows the TravelVerse fallback.
document.addEventListener("error", event => {
 if (event.target && event.target.tagName === "IMG") {
  event.target.classList.add("image-unavailable");
 }
}, true);

function setTheme(name) {
 const themes = ["violet","sunset","cream"];
 if (!themes.includes(name)) name = "violet";

 state.theme = name;
 document.documentElement.dataset.theme = name;

 const label = $("#themeToggle b");
 if (label) {
  label.textContent = name.charAt(0).toUpperCase() + name.slice(1);
 }

 try {
  localStorage.setItem(STORAGE.theme, name);
 } catch {
  /* theme just won't be remembered */
 }
}

if ($("#themeToggle")) {
 $("#themeToggle").addEventListener("click", () => {
  const themes = ["violet","sunset","cream"];
  const next = (themes.indexOf(state.theme) + 1) % themes.length;
  setTheme(themes[next]);
 });
}

setTheme(state.theme);

if ($("#year")) {
 $("#year").textContent = new Date().getFullYear();
}

if ($("#menuToggle")) {
 $("#menuToggle").addEventListener("click", () => {
  const open = $("#mainNav").classList.toggle("open");
  $("#menuToggle").setAttribute("aria-expanded", String(open));
 });
}

/* ================= LOCATION SYSTEM ================= */

function distanceBetween(lat1, lon1, lat2, lon2) {
 const R = 6371;
 const rad = n => n * Math.PI / 180;

 const dLat = rad(lat2-lat1);
 const dLon = rad(lon2-lon1);

 const a =
  Math.sin(dLat/2) ** 2 +
  Math.cos(rad(lat1)) *
  Math.cos(rad(lat2)) *
  Math.sin(dLon/2) ** 2;

 return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1-a));
}

function formatDistance(km) {
 if (km < 1) return Math.round(km * 1000) + " m away";
 return km.toFixed(1) + " km away";
}

// Area name lookup. Has its own 6 second timeout and never blocks places.
async function reverseGeocode(lat, lon) {
 const controller = new AbortController();
 const timer = setTimeout(() => controller.abort(), 6000);

 try {
  const response = await fetch(
   `https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=12&lat=${lat}&lon=${lon}`,
   { headers: { "Accept":"application/json" }, signal: controller.signal }
  );

  if (!response.ok) throw new Error("Location name unavailable");

  const data = await response.json();
  const a = data.address || {};

  return (
   a.city ||
   a.town ||
   a.village ||
   a.county ||
   a.state_district ||
   a.state ||
   "Your location"
  );
 } catch {
  return "Your current location";
 } finally {
  clearTimeout(timer);
 }
}

function getCategory(tags = {}) {
 if (
  tags.amenity === "place_of_worship" ||
  tags.religion ||
  tags.building === "temple"
 ) {
  // Mosques and churches are not temples.
  return /muslim|christian/.test(tags.religion || "") ? "Heritage" : "Temple";
 }

 if (
  tags.tourism === "museum" ||
  tags.historic ||
  tags.heritage ||
  tags.amenity === "arts_centre"
 ) return "Heritage";

 if (
  tags.leisure === "park" ||
  tags.natural ||
  tags.tourism === "viewpoint" ||
  tags.waterway
 ) return "Nature";

 if (
  tags.amenity === "restaurant" ||
  tags.amenity === "cafe" ||
  tags.amenity === "fast_food" ||
  tags.amenity === "food_court"
 ) return "Food";

 return "Attraction";
}

function getPlaceImage(category) {
 const images = {
  Temple:
   "https://images.unsplash.com/photo-1606293926075-69a00db5f9b4?auto=format&fit=crop&w=900&q=80",
  Heritage:
   "https://images.unsplash.com/photo-1518005020951-eccb494ad742?auto=format&fit=crop&w=900&q=80",
  Nature:
   "https://images.unsplash.com/photo-1470770841072-f978cf4d019e?auto=format&fit=crop&w=900&q=80",
  Food:
   "https://images.unsplash.com/photo-1540189549336-e6e99c3679fe?auto=format&fit=crop&w=900&q=80",
  Attraction:
   "https://images.unsplash.com/photo-1488646953014-85cb44e25828?auto=format&fit=crop&w=900&q=80"
 };

 return images[category] || images.Attraction;
}

function getCoordinates(element) {
 if (element.lat && element.lon) {
  return { lat: Number(element.lat), lon: Number(element.lon) };
 }

 if (element.center) {
  return { lat: Number(element.center.lat), lon: Number(element.center.lon) };
 }

 return null;
}

/* ================= NEARBY PLACES API ================= */

// Adds the distance from the current point and sorts nearest first.
function withDistance(items, lat, lon) {
 return items
  .map(p => ({ ...p, distance: distanceBetween(lat, lon, p.lat, p.lon) }))
  .sort((a, b) => a.distance - b.distance);
}

function buildQuery(lat, lon, radius) {
 return `
 [out:json][timeout:30];
 (
  nwr(around:${radius},${lat},${lon})["tourism"~"attraction|museum|viewpoint|zoo|artwork|gallery"];
  nwr(around:${radius},${lat},${lon})["historic"];
  nwr(around:${radius},${lat},${lon})["leisure"="park"];
  nwr(around:${radius},${lat},${lon})["amenity"="place_of_worship"];
  nwr(around:${radius},${lat},${lon})["amenity"~"restaurant|cafe|fast_food|food_court"];
 );
 out center tags 300;
 `;
}

// Ask all Overpass servers at the same time; the first good answer wins.
async function overpass(query, timeoutMs) {
 const endpoints = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter"
 ];
 const controllers = [];

 const tryEndpoint = async endpoint => {
  const controller = new AbortController();
  controllers.push(controller);
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
   const response = await fetch(endpoint, {
    method:"POST",
    body: "data=" + encodeURIComponent(query),
    headers: { "Content-Type":"application/x-www-form-urlencoded" },
    signal: controller.signal
   });

   if (!response.ok) throw new Error("Places service unavailable");

   const json = await response.json();
   if (!Array.isArray(json.elements)) throw new Error("Bad response");
   // A server that timed out inside Overpass answers 200 with an empty list.
   if (!json.elements.length && /timed out|runtime error|out of memory/i.test(json.remark || "")) {
    throw new Error("Places service busy");
   }
   return json;
  } finally {
   clearTimeout(timer);
  }
 };

 try {
  return await Promise.any(endpoints.map(tryEndpoint));
 } finally {
  controllers.forEach(c => c.abort());
 }
}

async function fetchNearbyPlaces(lat, lon) {
 // Same area visited in the last 6 hours: answer instantly from the cache.
 const cacheKey = `${STORAGE.places}:${lat.toFixed(2)},${lon.toFixed(2)}`;
 const cached = readStored(cacheKey, null);
 if (cached && Array.isArray(cached.items) && Date.now() - cached.t < 6 * 3600 * 1000) {
  return withDistance(cached.items, lat, lon);
 }

 // First the normal radius; if the servers are slow, a smaller area.
 let data = null;
 const attempts = [[state.locationRadius, 35000], [2500, 25000]];
 for (const [radius, ms] of attempts) {
  try {
   data = await overpass(buildQuery(lat, lon, radius), ms);
   break;
  } catch (error) {
   console.warn("Places attempt failed:", radius, error);
  }
 }

 if (!data) {
  // Old results are better than nothing.
  if (cached && Array.isArray(cached.items) && cached.items.length) {
   return withDistance(cached.items, lat, lon);
  }
  throw new Error("The map service is busy right now. Please try again in a minute.");
 }

 const found = data.elements
  .map(element => {
   const tags = element.tags || {};
   const coords = getCoordinates(element);
   const name = tags.name || tags["name:en"];

   if (!name || !coords) return null;

   const category = getCategory(tags);

   return {
    id: String(element.type) + "-" + element.id,
    name,
    category,
    lat: coords.lat,
    lon: coords.lon,
    image: getPlaceImage(category),
    address:
     tags["addr:street"] ||
     tags["addr:suburb"] ||
     tags["addr:city"] ||
     "",
    website: safeUrl(tags.website || tags["contact:website"]),
    openingHours: tags.opening_hours || "",
    phone: tags.phone || ""
   };
  })
  .filter(Boolean);

 // Remove duplicates (same name at almost the same spot), keep branches
 // of the same chain that are in different places.
 const unique = [];
 const seen = new Set();

 found.forEach(place => {
  const key = `${place.name.toLowerCase()}|${place.lat.toFixed(3)}|${place.lon.toFixed(3)}`;

  if (!seen.has(key)) {
   seen.add(key);
   unique.push(place);
  }
 });

 try {
  localStorage.setItem(cacheKey, JSON.stringify({ t: Date.now(), items: unique }));
 } catch {
  /* cache is optional */
 }

 return withDistance(unique, lat, lon);
}

/* ================= LOCATION REQUEST ================= */

// Re-render only when the visible page actually shows location data.
function renderIfLocationPage() {
 if (LOCATION_ROUTES.includes(currentRoute())) render();
}

function getPosition(options) {
 return new Promise((resolve, reject) =>
  navigator.geolocation.getCurrentPosition(resolve, reject, options)
 );
}

function locationErrorMessage(error) {
 if (error && error.code === 1) {
  return "Location permission is blocked. Click the lock icon next to the address bar, set Location to Allow, reload the page, or search a city below.";
 }
 if (error && error.code === 2) {
  return "Your device location is off or unavailable. Turn on location in your device settings (Windows: Settings → Privacy & security → Location) or search a city below.";
 }
 if (error && error.code === 3) {
  return "Location request timed out. Try again, or search a city below.";
 }
 return "Unable to get your current location. Try again, or search a city below.";
}

// Newest request wins, so a slow old request can't overwrite a newer one.
let loadToken = 0;

// Load the area name + nearby places for a point (GPS or searched city).
async function loadPlacesFor(lat, lon, knownName = "") {
 const token = ++loadToken;

 state.location = { lat, lon };
 state.locationStatus = "success";
 state.locationError = "";
 state.placesError = "";
 state.locationName = knownName || state.locationName || "";
 state.loadingPlaces = true;
 saveStored(STORAGE.loc, { lat, lon, name: state.locationName, t: Date.now() });
 renderIfLocationPage();

 // The area name no longer blocks the places list.
 if (!knownName) {
  reverseGeocode(lat, lon).then(name => {
   if (token !== loadToken) return;
   state.locationName = name;
   saveStored(STORAGE.loc, { lat, lon, name, t: Date.now() });
   renderIfLocationPage();
  });
 }

 try {
  const places = await fetchNearbyPlaces(lat, lon);
  if (token !== loadToken) return;
  state.places = places;
 } catch (error) {
  if (token !== loadToken) return;
  state.places = [];
  state.placesError = error?.message || "Nearby places could not be loaded.";
 }

 state.loadingPlaces = false;
 renderIfLocationPage();
}

async function requestLocation(force = false) {
 state.locationRequested = true;
 state.locationError = "";
 state.placesError = "";

 // Browsers only give location on https:// or localhost.
 if (!window.isSecureContext) {
  state.locationStatus = "error";
  state.loadingPlaces = false;
  state.locationError =
   "Location only works on https:// or localhost. Open the site with VS Code Live Server (localhost) or deploy it (Netlify / GitHub Pages), or search a city below.";
  renderIfLocationPage();
  return;
 }

 if (!navigator.geolocation) {
  state.locationStatus = "error";
  state.loadingPlaces = false;
  state.locationError = "Your browser does not support location services. Search a city below instead.";
  renderIfLocationPage();
  return;
 }

 // Show the last known location immediately, then refresh it quietly.
 const saved = readStored(STORAGE.loc, null);
 const hasSaved = !force && saved &&
  Number.isFinite(saved.lat) && Number.isFinite(saved.lon) &&
  Date.now() - saved.t < 24 * 3600 * 1000;

 if (hasSaved) {
  loadPlacesFor(saved.lat, saved.lon, saved.name || "");
 } else {
  state.locationStatus = "loading";
  state.loadingPlaces = true;
  renderIfLocationPage();
 }

 let position = null;
 let lastError = null;

 try {
  // Wi-Fi / network location first: fast on laptops.
  position = await getPosition({ enableHighAccuracy:false, timeout:7000, maximumAge:600000 });
 } catch (error) {
  lastError = error;
  // Not a permission problem: retry once with precise GPS.
  if (error.code !== 1) {
   try {
    position = await getPosition({ enableHighAccuracy:true, timeout:15000, maximumAge:60000 });
   } catch (second) {
    lastError = second;
   }
  }
 }

 if (!position) {
  if (hasSaved) {
   toast("Using your last known location.");
   return;
  }
  state.locationStatus = "error";
  state.loadingPlaces = false;
  state.locationError = locationErrorMessage(lastError);
  renderIfLocationPage();
  return;
 }

 const lat = position.coords.latitude;
 const lon = position.coords.longitude;

 // Same area as the saved location: it is already loaded.
 if (hasSaved && distanceBetween(saved.lat, saved.lon, lat, lon) < 1) return;

 await loadPlacesFor(lat, lon);
}

// Manual fallback: find a city by name with OpenStreetMap search.
async function searchCity(query) {
 const q = String(query || "").trim();
 if (!q) return;

 state.locationStatus = "loading";
 state.loadingPlaces = true;
 renderIfLocationPage();

 try {
  const response = await fetch(
   "https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=" + encodeURIComponent(q),
   { headers: { "Accept":"application/json" }, signal: AbortSignal.timeout(10000) }
  );
  if (!response.ok) throw new Error("search failed");

  const [hit] = await response.json();
  if (!hit) throw new Error("not found");

  const name = String(hit.name || hit.display_name || q).split(",")[0];
  await loadPlacesFor(Number(hit.lat), Number(hit.lon), name);
 } catch {
  state.loadingPlaces = false;
  state.locationStatus = "error";
  state.locationError = `Couldn't find "${q}". Check the spelling and try again.`;
  renderIfLocationPage();
 }
}

/* ================= DESTINATIONS ================= */

const destinations = [
 {
  name:"Varanasi",
  sub:"Rituals along the river",
  tag:"Culture & heritage",
  image:"https://images.unsplash.com/photo-1561359313-0639aad49ca6?auto=format&fit=crop&w=900&q=85"
 },
 {
  name:"Jaipur",
  sub:"Colourful streets and forts",
  tag:"Royal getaway",
  image:"https://images.unsplash.com/photo-1599661046827-dacff0c0f09a?auto=format&fit=crop&w=900&q=85"
 },
 {
  name:"Manali",
  sub:"Mountains made for slowing down",
  tag:"Mountain air",
  image:"https://images.unsplash.com/photo-1470770841072-f978cf4d019e?auto=format&fit=crop&w=900&q=85"
 },
 {
  name:"Sri Lanka",
  sub:"Island life and beautiful coastlines",
  tag:"Island escape",
  image:"https://images.unsplash.com/photo-1516483638261-f4dbaf036963?auto=format&fit=crop&w=900&q=85"
 }
];

function imageCard(item) {
 return `
 <article class="destination-card">
  <img loading="lazy" src="${item.image}" alt="${escapeHTML(item.name)}">
  <div class="destination-info">
   <span class="tag">${escapeHTML(item.tag)}</span>
   <h3>${escapeHTML(item.name)}</h3>
   <small>${escapeHTML(item.sub)}</small>
  </div>
 </article>`;
}

/* ================= HOME PAGE ================= */

function home() {
 return `
 <section class="hero hero-redesign">
  <div class="hero-copy">
   <span class="eyebrow">YOUR NEXT CHAPTER STARTS HERE</span>
   <h1>Take the <em>scenic</em><br>route.</h1>
   <p>Discover places around you, plan thoughtful trips and make every journey worth remembering.</p>

   <div class="hero-actions">
    <a class="btn" href="#quick">Start planning ↗</a>
    <a class="btn secondary" href="#explore">Explore nearby ⌖</a>
   </div>

   <div class="hero-meta">
    <div><strong>01</strong> Discover places</div>
    <div><strong>02</strong> Plan your trip</div>
    <div><strong>03</strong> Make memories</div>
   </div>
  </div>

  <div class="hero-art hero-collage">
   <div class="hero-photo hero-photo-main">
    <img src="https://images.unsplash.com/photo-1470770841072-f978cf4d019e?auto=format&fit=crop&w=1500&q=90" alt="Beautiful mountain lake">
   </div>
   <div class="hero-photo hero-photo-small">
    <img src="https://images.unsplash.com/photo-1516483638261-f4dbaf036963?auto=format&fit=crop&w=900&q=90" alt="Colourful travel destination">
   </div>
   <div class="floating-note note-top">
    <small>YOUR NEXT STOP</small>
    <strong>Somewhere unforgettable ✦</strong>
   </div>
   <div class="floating-note note-bottom">
    <span class="note-icon">✦</span>
    <div><small>TRAVEL MOOD</small><strong>Curious & carefree</strong></div>
   </div>
  </div>
 </section>

 <div class="trust-row">
  <span>✦ <b>Nearby discoveries</b></span>
  <span>⌁ Simple trip planning</span>
  <span>◈ Places worth discovering</span>
  <span>◎ Your own journey</span>
 </div>

 <div class="section-head reveal">
  <div>
   <span class="eyebrow">Handpicked inspiration</span>
   <h2>Places worth the journey</h2>
  </div>
  <p>Explore new destinations and find inspiration for your next adventure.</p>
 </div>

 <div class="destination-grid">
  ${destinations.map(imageCard).join("")}
 </div>

 <div class="section-head reveal">
  <div>
   <span class="eyebrow">A better way to plan</span>
   <h2>Every detail, in its place</h2>
  </div>
  <p>From your first idea to the final checklist, keep your travel plans organised.</p>
 </div>

 <div class="feature-grid">
  <article class="feature-card">
   <div class="feature-icon">✧</div>
   <h3>Quick Trip Planner</h3>
   <p>Create sample trip ideas based on your time, budget and interests.</p>
  </article>
  <article class="feature-card">
   <div class="feature-icon">⌖</div>
   <h3>Explore Nearby</h3>
   <p>Find attractions and interesting places around your current location.</p>
  </article>
  <article class="feature-card">
   <div class="feature-icon">▦</div>
   <h3>Stay Organised</h3>
   <p>Track your expenses, packing list and travel ideas in one place.</p>
  </article>
 </div>`;
}

/* ================= EXPLORE PAGE ================= */

function getFilteredPlaces() {
 const query = state.search.trim().toLowerCase();

 return state.places
  .filter(place => {
   const categoryMatch =
    state.category === "All" ||
    place.category === state.category;

   const searchMatch =
    !query ||
    `${place.name} ${place.category} ${place.address}`.toLowerCase().includes(query);

   return categoryMatch && searchMatch;
  })
  .sort((a,b) => {
   if (state.sort === "name") return a.name.localeCompare(b.name);
   return a.distance - b.distance;
  });
}

// One card template, used by both the page render and live search.
function placeCard(place) {
 const saved = isSaved(place.id);
 const site = safeUrl(place.website);

 return `
 <article class="place-card">
  <div class="place-image">
   <img loading="lazy" src="${place.image}" alt="${escapeHTML(place.name)}">
   <button class="heart" type="button"
    data-fav="${escapeHTML(place.id)}"
    aria-label="${saved ? "Remove" : "Save"} ${escapeHTML(place.name)}"
    aria-pressed="${saved}">
    ${saved ? "♥" : "♡"}
   </button>
  </div>

  <div class="place-content">
   <span class="tag">${escapeHTML(place.category)}</span>
   <h3>${escapeHTML(place.name)}</h3>
   <p>📍 ${formatDistance(place.distance)}</p>
   ${place.address ? `<small>${escapeHTML(place.address)}</small>` : ""}
   ${place.openingHours ? `<small>Hours: ${escapeHTML(place.openingHours)}</small>` : ""}
   <p class="place-links">
    <a href="${directionsUrl(place.lat, place.lon)}" target="_blank" rel="noopener">Directions ↗</a>
    ${site ? `<a href="${escapeHTML(site)}" target="_blank" rel="noopener">Website ↗</a>` : ""}
   </p>
  </div>
 </article>`;
}

function exploreGridHTML(list) {
 if (state.locationStatus === "error") {
  return `<div class="empty-state">Allow location access or search a city above to discover places.</div>`;
 }
 if (state.placesError && !state.loadingPlaces) {
  return `<div class="empty-state">Places couldn't be loaded. Use "Load places again" above.</div>`;
 }
 if (state.locationStatus === "idle" || (state.loadingPlaces && !state.places.length)) {
  return `<div class="empty-state">Searching for nearby places...</div>`;
 }
 if (!list.length) {
  return state.search.trim()
   ? `<div class="empty-state">No places match your search.</div>`
   : `<div class="empty-state">No places found in this category. Try another category or refresh your location.</div>`;
 }
 return list.map(placeCard).join("");
}

function explore() {
 const list = getFilteredPlaces();

 let locationMessage = "";

 if (state.locationStatus === "idle" || (state.locationStatus === "loading" && !state.location)) {
  locationMessage = `
   <div class="location-status">
    <span class="location-loader">⌖</span>
    <div>
     <b>Finding places around you...</b>
     <p>Please allow location access when your browser asks.</p>
    </div>
   </div>`;
 } else if (state.locationStatus === "error") {
  locationMessage = `
   <div class="location-error">
    <h3>We couldn't find your location</h3>
    <p>${escapeHTML(state.locationError)}</p>
    <button class="btn js-refresh-location" type="button">Try again ↻</button>
    <form class="expense-form" id="cityForm">
     <input class="field" name="city" placeholder="Or type a city name" required maxlength="80" aria-label="City name">
     <button class="btn small">Search city</button>
    </form>
   </div>`;
 } else if (state.placesError && !state.loadingPlaces) {
  locationMessage = `
   <div class="location-error">
    <h3>Location found, but places didn't load</h3>
    <p>${escapeHTML(state.placesError)} The map service may be busy.</p>
    <button class="btn js-reload-places" type="button">Load places again ↻</button>
   </div>`;
 } else if (state.loadingPlaces) {
  locationMessage = `
   <div class="location-status">
    <span class="location-loader">⌖</span>
    <div>
     <b>Searching nearby places...</b>
     <p>Getting attractions around ${escapeHTML(state.locationName || "your location")}.</p>
    </div>
   </div>`;
 } else {
  locationMessage = `
   <div class="location-status">
    <span>📍</span>
    <div>
     <b>Showing places near ${escapeHTML(state.locationName || "your location")}</b>
     <p>${state.places.length} places found around you.</p>
    </div>
    <button class="chip js-refresh-location" type="button">Refresh location ↻</button>
   </div>`;
 }

 return `
 <section class="page-intro">
  <span class="eyebrow">Discover your surroundings</span>
  <h1>Explore places.</h1>
  <p>Find attractions, temples, parks, food spots and interesting places around your current location.</p>
 </section>

 ${locationMessage}

 <div class="explore-layout">
  <div>
   <div class="filter-row">
    ${["All","Temple","Heritage","Nature","Food","Attraction"].map(category => `
     <button class="chip ${state.category===category?"active":""}" type="button"
      data-category="${category}">
      ${category}
     </button>
    `).join("")}
   </div>

   <div class="explore-grid">
    ${exploreGridHTML(list)}
   </div>
  </div>

  <aside class="side-panel">
   <h3>Find your place</h3>

   <label class="muted" for="placeSearch">Search nearby places</label>
   <input class="field" id="placeSearch"
    value="${escapeHTML(state.search)}"
    placeholder="Search temples, parks, food...">

   <label class="muted" for="placeSort">Sort by</label>
   <select class="field" id="placeSort">
    <option value="distance" ${state.sort==="distance"?"selected":""}>Nearest first</option>
    <option value="name" ${state.sort==="name"?"selected":""}>Name A–Z</option>
   </select>

   <p class="muted" id="placeCount" style="font-size:.8rem;margin-top:17px">
    ${list.length} places shown.
   </p>

   <button class="btn secondary small js-refresh-location" type="button">
    Update my location ↻
   </button>
  </aside>
 </div>`;
}

/* ================= QUICK TRIP ================= */

// The old "start point" step was removed: Railway Station / Bus Stand were
// never used. Trips now always start from the current location.
const steps = [
 {
  key:"hours",
  title:"How much time do you have?",
  sub:"Choose the time available for your trip.",
  opts:[[2,"2 hours"],[4,"4 hours"],[6,"6 hours"],[8,"Full day"]]
 },
 {
  key:"budget",
  title:"What's your budget?",
  sub:"Set an approximate budget for your day.",
  opts:[[500,"Up to ₹500"],[1000,"Up to ₹1,000"],[2000,"Up to ₹2,000"],[4000,"Up to ₹4,000"]]
 },
 {
  key:"people",
  title:"Who's travelling with you?",
  sub:"Choose the size of your group.",
  opts:[[1,"Solo"],[2,"2 people"],[4,"4 people"],[6,"6 people"]]
 },
 {
  key:"mode",
  title:"How would you like to get around?",
  sub:"Choose your preferred transport.",
  opts:[["Walk","Walking"],["Bike","Bike"],["Auto","Auto"],["Cab","Cab"]]
 },
 {
  key:"interests",
  title:"What would you love to explore?",
  sub:"Select one or more interests.",
  multi:true,
  opts:[["Temple","Temples"],["Heritage","Heritage"],["Nature","Nature & parks"],["Food","Local food"],["Attraction","Other attractions"]]
 },
 {
  key:"returnTrip",
  title:"Would you like to return to your start point?",
  sub:"We'll account for a return journey in the estimate.",
  opts:[[true,"Yes, return"],[false,"One way"]]
 }
];

// rate = ₹ per km per vehicle, speed = km/h, seats = people per vehicle
const TRANSPORT = {
 Walk:{rate:0,  speed:4.5, seats:Infinity, gmode:"walking"},
 Bike:{rate:5,  speed:22,  seats:2,        gmode:"driving"},
 Auto:{rate:14, speed:18,  seats:3,        gmode:"driving"},
 Cab: {rate:20, speed:22,  seats:4,        gmode:"driving"}
};
const VISIT_MINUTES = 40;
const ROAD_FACTOR = 1.3; // straight-line distance → rough road distance

// Nearest-next-stop route that fits inside the user's time.
function buildRoute(pool, maxStops, answers) {
 const start = state.location;
 const t = TRANSPORT[answers.mode] || TRANSPORT.Auto;
 const limit = answers.hours * 60;
 const travelMin = km => km / t.speed * 60;

 const remaining = [...pool];
 const stops = [];
 let current = start;
 let km = 0;
 let minutes = 0;

 while (stops.length < maxStops && remaining.length) {
  let bestIndex = 0;
  let bestDist = Infinity;

  remaining.forEach((place, i) => {
   const d = distanceBetween(current.lat, current.lon, place.lat, place.lon);
   if (d < bestDist) { bestDist = d; bestIndex = i; }
  });

  const next = remaining[bestIndex];
  const legKm = bestDist * ROAD_FACTOR;
  const backKm = answers.returnTrip
   ? distanceBetween(next.lat, next.lon, start.lat, start.lon) * ROAD_FACTOR
   : 0;
  const newMinutes = minutes + travelMin(legKm) + VISIT_MINUTES;

  if (newMinutes + travelMin(backKm) > limit) break;

  stops.push(next);
  km += legKm;
  minutes = newMinutes;
  current = next;
  remaining.splice(bestIndex, 1);
 }

 if (!stops.length) return null;

 if (answers.returnTrip) {
  const backKm = distanceBetween(current.lat, current.lon, start.lat, start.lon) * ROAD_FACTOR;
  km += backKm;
  minutes += travelMin(backKm);
 }

 const vehicles = Number.isFinite(t.seats) ? Math.ceil(answers.people / t.seats) : 0;
 const transport = km * t.rate * vehicles;
 const food = answers.hours >= 4 ? 120 * answers.people : 0;
 const cost = transport + food;

 // Google Maps link with every stop as a waypoint.
 const point = p => `${p.lat},${p.lon}`;
 const destination = answers.returnTrip ? start : stops[stops.length - 1];
 const waypoints = answers.returnTrip ? stops : stops.slice(0, -1);
 let mapsUrl =
  "https://www.google.com/maps/dir/?api=1" +
  `&origin=${point(start)}&destination=${point(destination)}&travelmode=${t.gmode}`;
 if (waypoints.length) {
  mapsUrl += "&waypoints=" + encodeURIComponent(waypoints.map(point).join("|"));
 }

 return {
  stops,
  km,
  minutes,
  cost,
  overBudget: cost > answers.budget,
  mapsUrl
 };
}

function tripOptions() {
 const answers = state.wizard.answers;

 if (!state.location || !state.places.length) {
  return {
   plans: [],
   message: "We need your location and nearby places to build a trip. Open Explore, allow location access, then try again."
  };
 }

 let pool = state.places.filter(place =>
  answers.interests.length === 0 ||
  answers.interests.includes(place.category)
 );

 if (!pool.length) pool = state.places;

 const templates = [
  {name:"Easy on the pocket", desc:"A short, relaxed route with just a couple of stops.", maxStops:2},
  {name:"Balanced day out", desc:"A mix of highlights and breathing room.", maxStops:4},
  {name:"See a little more", desc:"As many stops as your time allows.", maxStops:6}
 ];

 const seen = new Set();
 const plans = [];

 templates.forEach(template => {
  const route = buildRoute(pool, template.maxStops, answers);
  if (!route) return;

  const key = route.stops.map(s => s.id).join(",");
  if (seen.has(key)) return;
  seen.add(key);

  plans.push({...template, ...route});
 });

 return {
  plans,
  message: plans.length
   ? ""
   : "No stops fit in the time you chose. Try more hours or a faster way to travel."
 };
}

function quick() {
 const wizard = state.wizard;

 if (wizard.results) {
  const {plans, message} = wizard.results;
  const labels = ["VALUE PICK","BALANCED","MORE TO EXPLORE"];

  return `
   <section class="page-intro">
    <span class="eyebrow">Your trip ideas</span>
    <h1>${plans.length > 1 ? "Ways to go." : "Your trip."}</h1>
    <p>These are rough estimates based on straight-line distances, not live routes or verified prices.</p>
   </section>

   ${plans.length ? `
   <div class="results">
    ${plans.map((plan,index) => `
     <article class="result-card">
      <span class="tag">${labels[index] || "OPTION"}</span>
      <h3>${escapeHTML(plan.name)}</h3>
      <p>${escapeHTML(plan.desc)}</p>
      <div class="result-stat"><span>Estimated cost</span><b>${money(plan.cost)}</b></div>
      <div class="result-stat"><span>Estimated time</span><b>${minutesLabel(plan.minutes)}</b></div>
      <div class="result-stat"><span>Distance</span><b>${plan.km.toFixed(1)} km</b></div>
      ${plan.overBudget
       ? `<p style="margin-top:10px">⚠ Over your ${money(state.wizard.answers.budget)} budget</p>`
       : ""}
      <ol class="result-list">
       ${plan.stops.map(p => `<li>${escapeHTML(p.name)} <small class="muted">(${escapeHTML(p.category)})</small></li>`).join("")}
      </ol>
      <a class="btn secondary small" style="margin-top:12px" href="${plan.mapsUrl}" target="_blank" rel="noopener">Open route in Maps ↗</a>
     </article>
    `).join("")}
   </div>` : `
   <div class="empty-state">
    ${escapeHTML(message)}
    <p style="margin-top:12px"><a class="btn secondary small" href="#explore">Go to Explore</a></p>
   </div>`}

   <button class="btn" id="restartTrip" type="button" style="margin-top:25px">Plan another trip ↻</button>`;
 }

 const step = steps[wizard.step];
 const answer = wizard.answers[step.key];

 return `
 <section class="page-intro">
  <span class="eyebrow">A little planning goes a long way</span>
  <h1>Quick Trip.</h1>
  <p>Tell us what works for you. We'll create trip ideas starting from your current location.</p>
 </section>

 <section class="wizard">
  <div class="progress-track">
   <div class="progress-fill" style="width:${(wizard.step+1)/steps.length*100}%"></div>
  </div>

  <div class="wizard-top">
   <span>STEP ${wizard.step+1} OF ${steps.length}</span>
   <span>${Math.round((wizard.step+1)/steps.length*100)}% complete</span>
  </div>

  <h2>${step.title}</h2>
  <p class="wizard-sub">${step.sub}</p>

  <div class="option-grid">
   ${step.opts.map(([value,label]) => {
    const active = step.multi ? answer.includes(value) : answer === value;

    return `
     <button class="option ${active?"selected":""}" type="button"
      data-option="${encodeURIComponent(JSON.stringify(value))}">
      <span>${active?"✓":"✦"}</span>
      ${escapeHTML(label)}
     </button>`;
   }).join("")}
  </div>

  <div class="wizard-actions">
   <button class="btn secondary" id="wizardBack" type="button" ${wizard.step===0?"disabled":""}>← Back</button>
   <button class="btn" id="wizardNext" type="button">
    ${wizard.step===steps.length-1?"Show my ideas":"Continue →"}
   </button>
  </div>
 </section>`;
}

/* ================= DASHBOARD ================= */

function dashboard() {
 const spent = state.expenses.reduce((sum,e) => sum + Number(e.amount), 0);
 const packed = state.packing.filter(item => item.done).length;

 return `
 <section class="page-intro">
  <span class="eyebrow">Your travel control centre</span>
  <h1>Trip dashboard.</h1>
  <p>Keep track of your budget and packing progress.</p>
 </section>

 <div class="dashboard-grid">
  <article class="dash-card">
   <span class="eyebrow">Current location</span>
   <h3>${escapeHTML(state.locationName || (state.locationStatus === "error" ? "Not detected" : "Detecting..."))}</h3>
   <p class="metric">📍</p>
   <p class="metric-sub">Based on your device location</p>
  </article>

  <article class="dash-card">
   <span class="eyebrow">Budget used</span>
   <p class="metric">${money(spent)}</p>
   <p class="metric-sub">of ${money(5000)} sample budget</p>
   <div class="progress-line">
    <span style="width:${Math.min(100,spent/5000*100)}%"></span>
   </div>
  </article>

  <article class="dash-card">
   <span class="eyebrow">Packing progress</span>
   <p class="metric">${packed}/${state.packing.length}</p>
   <p class="metric-sub">Items ready to go</p>
   <div class="progress-line">
    <span style="width:${state.packing.length?packed/state.packing.length*100:0}%"></span>
   </div>
  </article>

  <article class="dash-card">
   <span class="eyebrow">Saved places</span>
   <p class="metric">${state.favorites.length}</p>
   <p class="metric-sub">Your favourite discoveries</p>
  </article>

  <article class="dash-card wide">
   <h3>Budget tracker</h3>

   ${state.expenses.length ? state.expenses.map((expense,index) => `
    <div class="expense-row">
     <span>${escapeHTML(expense.name)}</span>
     <span style="display:flex;align-items:center;gap:12px">
      <b>${money(expense.amount)}</b>
      <button class="chip" type="button" data-delete-expense="${index}" aria-label="Delete ${escapeHTML(expense.name)}">✕</button>
     </span>
    </div>
   `).join("") : `<p class="muted">No expenses added yet.</p>`}

   <form class="expense-form" id="expenseForm">
    <input class="field" name="name" placeholder="Expense name" required maxlength="60">
    <input class="field" name="amount" type="number" min="1" placeholder="₹" required>
    <button class="btn small">Add</button>
   </form>
  </article>

  <article class="dash-card wide">
   <h3>Packing checklist</h3>

   ${state.packing.map((item,index) => `
    <label class="packing-row">
     <input type="checkbox" data-pack="${index}" ${item.done?"checked":""}>
     <span style="${item.done?"text-decoration:line-through;opacity:.55":""}">
      ${escapeHTML(item.name)}
     </span>
     <button type="button" class="chip" data-delete-pack="${index}" aria-label="Delete ${escapeHTML(item.name)}">✕</button>
    </label>
   `).join("")}

   <form class="expense-form" id="packForm">
    <input class="field" name="item" placeholder="Add packing item" required maxlength="60">
    <button class="btn small">Add item</button>
   </form>
  </article>

  <article class="dash-card wide">
   <h3>Saved places</h3>
   ${state.favorites.length
    ? state.favorites.map(place => `
     <div class="expense-row">
      <span>${escapeHTML(place.name)} <small class="muted">· ${escapeHTML(place.category)}</small></span>
      <span style="display:flex;align-items:center;gap:12px">
       <a href="${directionsUrl(place.lat, place.lon)}" target="_blank" rel="noopener">Directions ↗</a>
       <button class="chip" type="button" data-fav="${escapeHTML(place.id)}" aria-label="Remove ${escapeHTML(place.name)}">✕</button>
      </span>
     </div>`).join("")
    : `<p class="muted">Save places from Explore to see them here.</p>`
   }
  </article>
 </div>`;
}

/* ================= MY TRIPS ================= */

function trips() {
 const data = [
  {name:"My next adventure",date:"Choose your travel dates",people:2,status:"Planning",img:destinations[0].image,tab:"Upcoming"},
  {name:"A new destination",date:"Date not selected",people:2,status:"Idea saved",img:destinations[1].image,tab:"Upcoming"},
  {name:"Past memories",date:"Completed journey",people:3,status:"Completed",img:destinations[2].image,tab:"Completed"}
 ].filter(item => item.tab === state.tripsTab);

 return `
 <section class="page-intro">
  <span class="eyebrow">All your travel ideas</span>
  <h1>My journeys.</h1>
  <p>Keep upcoming ideas and past adventures together.</p>
 </section>

 <div class="filter-row">
  <button class="chip ${state.tripsTab==="Upcoming"?"active":""}" type="button" data-trip-tab="Upcoming">Upcoming</button>
  <button class="chip ${state.tripsTab==="Completed"?"active":""}" type="button" data-trip-tab="Completed">Completed</button>
 </div>

 <div class="trip-list">
  ${data.map(item => `
   <article class="trip-card">
    <img src="${item.img}" alt="${escapeHTML(item.name)}">
    <div class="trip-card-content">
     <span class="tag">${escapeHTML(item.status)}</span>
     <h3>${escapeHTML(item.name)}</h3>
     <p>${escapeHTML(item.date)} · ${item.people} travellers</p>
     <a class="btn secondary small" href="#explore">Explore places ↗</a>
    </div>
   </article>
  `).join("")}
 </div>`;
}

/* ================= TRAVEL GUIDE ================= */

// Status line under the "Your surroundings" card.
function guideStatus() {
 if (state.locationStatus === "error") return "Location unavailable. Open Explore and search a city.";
 if (!state.location) return "Finding your location...";
 if (state.loadingPlaces && !state.places.length) return "Searching nearby places...";
 if (state.placesError && !state.places.length) return "Places couldn't load. Open Explore and tap Load places again.";
 return `${state.places.length} nearby places discovered.`;
}

function assistant() {
 return `
 <section class="page-intro">
  <span class="eyebrow">A little help along the way</span>
  <h1>Your travel guide.</h1>
  <p>Ask about nearby places, local food and trip ideas.</p>
 </section>

 <div class="chat-layout">
  <section class="chat-box">
   <div class="chat-messages" id="chatMessages" aria-live="polite">
    ${state.chat.map(message => `
     <div class="message ${message.who==="user"?"user":""}">
      ${escapeHTML(message.text)}
     </div>
    `).join("")}
   </div>

   <div class="filter-row" style="padding:0 14px;margin:0">
    <button class="chip" type="button" data-prompt="Suggest nearby places">Nearby places</button>
    <button class="chip" type="button" data-prompt="Suggest temples nearby">Temples</button>
    <button class="chip" type="button" data-prompt="Suggest nearby food places">Local food</button>
    <button class="chip" type="button" data-prompt="Plan a budget day">Budget day</button>
   </div>

   <form class="chat-form" id="chatForm">
    <input class="field" name="message" placeholder="Ask about a place..." autocomplete="off" required>
    <button class="btn small">Send</button>
   </form>
  </section>

  <aside class="guide-card">
   <img src="${getPlaceImage("Attraction")}" alt="Travel destination">
   <div>
    <span class="eyebrow">Your surroundings</span>
    <h3 style="margin:8px 0">${escapeHTML(state.locationName || "Discover nearby")}</h3>
    <p class="muted">${escapeHTML(guideStatus())}</p>
    ${state.location && state.placesError && !state.places.length
     ? `<button class="btn small js-reload-places" type="button" style="margin-top:12px">Try again ↻</button>`
     : ""}
    <a href="#explore" class="btn secondary small" style="margin-top:15px">Explore places</a>
   </div>
  </aside>
 </div>`;
}

/* ================= CHAT LOGIC ================= */

function listPlaces(items, withDistance = true) {
 return items
  .map(p => withDistance ? `${p.name} (${formatDistance(p.distance)})` : p.name)
  .join(", ");
}

// Category words are checked FIRST, so "temples nearby" gives temples
// and not just the closest places of any kind.
const INTENTS = [
 {key:"Temple",   label:"temples",         re:/temple|mandir|dharm|religio|darshan|gurudwara|pooja|puja/},
 {key:"Food",     label:"food places",     re:/food|restaurant|cafe|khana|hungry|eat\b|snack|dhaba|chai/},
 {key:"Heritage", label:"heritage places", re:/heritage|museum|history|historic|fort\b|monument/},
 {key:"Nature",   label:"nature spots",    re:/nature|park|garden|lake|peaceful|green|viewpoint|shaant/}
];

// Returns a message if places can't be used yet, otherwise "".
function placesMissing() {
 if (state.loadingPlaces && !state.places.length) return "I'm still loading places around you. Give it a few seconds and ask again.";
 if (!state.location) return "I don't have your location yet. Open Explore, allow location access (or search a city), then ask again.";
 if (state.placesError && !state.places.length) return "Places couldn't be loaded right now. Open Explore and tap \"Load places again\".";
 if (!state.places.length) return "I couldn't find any places around here. Try Explore with another city.";
 return "";
}

function chatReply(question) {
 const q = question.toLowerCase();
 const intent = INTENTS.find(i => i.re.test(q));
 const wantsPlan = /plan|itinerary|trip|day\b/.test(q);
 const wantsBudget = /budget|cheap|sasta|money|kharcha/.test(q);

 if (/^(hi|hello|hey|namaste|hii)\b/.test(q)) {
  return "Hi! Ask me for nearby temples, food, parks, heritage places or a quick day plan.";
 }

 if (intent && !wantsPlan) {
  const missing = placesMissing();
  if (missing) return missing;

  const items = state.places.filter(p => p.category === intent.key).slice(0,6);
  return items.length
   ? `Nearby ${intent.label} around ${state.locationName || "you"}: ${listPlaces(items)}.`
   : `I couldn't find ${intent.label} in the loaded results. Try another category or refresh your location.`;
 }

 if (wantsPlan) {
  const missing = placesMissing();
  if (missing) return missing;

  // One stop from each category first, then fill up to four.
  const picked = [];
  const used = new Set();
  state.places.forEach(p => {
   if (picked.length < 4 && !used.has(p.category)) { used.add(p.category); picked.push(p); }
  });
  state.places.forEach(p => {
   if (picked.length < 4 && !picked.includes(p)) picked.push(p);
  });

  return `A sample day near ${state.locationName || "you"}: ${listPlaces(picked)}.` +
   (wantsBudget ? " Keep the stops close together and share rides to save money." : "") +
   " Check timings before you leave. Quick Trip can build a timed route.";
 }

 if (wantsBudget) {
  return "To keep costs low: pick places close to each other, walk or share rides, and budget about ₹120 per person for food. Quick Trip can fit a route to your budget.";
 }

 if (/nearby|near me|around|place|suggest|paas|dekh|visit/.test(q)) {
  const missing = placesMissing();
  if (missing) return missing;

  return `Closest places near ${state.locationName || "you"}: ${listPlaces(state.places.slice(0,6))}. Open Explore to see more.`;
 }

 return "I can help with nearby temples, food, parks, heritage places, budget tips or a sample day plan. This is a demo guide, not a live AI chatbot.";
}

function sendChat(message) {
 const question = String(message || "").trim();
 if (!question) return;

 state.chat.push({who:"user", text:question});
 state.chat.push({who:"bot", text:chatReply(question)});

 // Keep only the latest 60 messages in storage.
 state.chat = state.chat.slice(-60);
 saveStored(STORAGE.chat, state.chat);
 render();
}

/* ================= PAGE RENDERING ================= */

const pages = {
 home,
 explore,
 quick,
 dashboard,
 trips,
 ai:assistant
};

function reveal() {
 const elements = $$(".reveal");

 if (!("IntersectionObserver" in window)) {
  elements.forEach(el => el.classList.add("visible"));
  return;
 }

 const observer = new IntersectionObserver(entries => {
  entries.forEach(entry => {
   if (entry.isIntersecting) {
    entry.target.classList.add("visible");
    observer.unobserve(entry.target);
   }
  });
 }, {threshold:.12});

 elements.forEach(el => observer.observe(el));
}

function render() {
 const route = currentRoute();

 // If the user is typing in a field on this same page, remember it so a
 // background re-render (e.g. places finishing loading) doesn't wipe it.
 let keep = null;
 const active = document.activeElement;
 if (route === state.lastRoute && active && app.contains(active) && active.matches("input.field")) {
  keep = {
   id: active.id,
   form: active.form ? active.form.id : "",
   name: active.name,
   value: active.value,
   start: active.selectionStart,
   end: active.selectionEnd
  };
 }

 app.innerHTML = (pages[route] || home)();

 $$(".nav-link").forEach(link => {
  link.classList.toggle("active", link.getAttribute("href") === "#" + route);
 });

 if (route !== state.lastRoute) {
  if ($("#mainNav")) $("#mainNav").classList.remove("open");
  if ($("#menuToggle")) $("#menuToggle").setAttribute("aria-expanded","false");
 }

 reveal();

 if (route === "ai") {
  const messages = $("#chatMessages");
  if (messages) messages.scrollTop = messages.scrollHeight;
 }

 const restored = keep && (
  keep.id
   ? document.getElementById(keep.id)
   : keep.form && keep.name ? $(`#${keep.form} [name="${keep.name}"]`) : null
 );

 if (restored) {
  restored.value = keep.value;
  restored.focus({preventScroll:true});
  try { restored.setSelectionRange(keep.start, keep.end); } catch { /* number inputs */ }
 } else if (route !== state.lastRoute && app.focus) {
  app.focus({preventScroll:true});
 }

 state.lastRoute = route;

 // Ask for location the first time a page that needs it is opened.
 if (LOCATION_ROUTES.includes(route) && !state.locationRequested) {
  state.locationRequested = true;
  setTimeout(() => requestLocation(), 0);
 }
}

window.addEventListener("hashchange", render);

/* ================= CLICK EVENTS ================= */

function toggleFavourite(id) {
 if (isSaved(id)) {
  state.favorites = state.favorites.filter(f => f.id !== id);
 } else {
  const place = state.places.find(p => p.id === id);
  if (!place) return;
  state.favorites = [...state.favorites, {
   id: place.id,
   name: place.name,
   category: place.category,
   lat: place.lat,
   lon: place.lon
  }];
 }

 saveStored(STORAGE.favorites, state.favorites);
 toast(isSaved(id) ? "Saved to favourites" : "Removed from favourites");
}

app.addEventListener("click", event => {
 const target = event.target;

 // Retry / refresh location (force = ignore the saved location)
 if (target.closest(".js-refresh-location")) {
  requestLocation(true);
  return;
 }

 // Location is known, only the places request failed
 if (target.closest(".js-reload-places") && state.location) {
  loadPlacesFor(state.location.lat, state.location.lon, state.locationName);
  return;
 }

 // Category filter
 const category = target.closest("[data-category]");
 if (category) {
  state.category = category.dataset.category;
  render();
  return;
 }

 // Favourite places (Explore hearts + Dashboard remove buttons)
 const favourite = target.closest("[data-fav]");
 if (favourite) {
  const id = favourite.dataset.fav;
  toggleFavourite(id);

  if (currentRoute() === "dashboard") {
   render();
  } else {
   const saved = isSaved(id);
   const place = state.places.find(p => p.id === id);
   favourite.textContent = saved ? "♥" : "♡";
   favourite.setAttribute("aria-pressed", String(saved));
   if (place) favourite.setAttribute("aria-label", `${saved ? "Remove" : "Save"} ${place.name}`);
  }
  return;
 }

 // Delete expense
 const deleteExpense = target.closest("[data-delete-expense]");
 if (deleteExpense) {
  state.expenses.splice(Number(deleteExpense.dataset.deleteExpense),1);
  saveStored(STORAGE.expenses,state.expenses);
  render();
  toast("Expense deleted");
  return;
 }

 // Delete packing item
 const deletePack = target.closest("[data-delete-pack]");
 if (deletePack) {
  event.preventDefault(); // don't toggle the checkbox in the same label
  state.packing.splice(Number(deletePack.dataset.deletePack),1);
  saveStored(STORAGE.packing,state.packing);
  render();
  toast("Packing item deleted");
  return;
 }

 // Quick trip options
 const option = target.closest("[data-option]");
 if (option) {
  const step = steps[state.wizard.step];
  const value = JSON.parse(decodeURIComponent(option.dataset.option));

  if (step.multi) {
   const selected = state.wizard.answers[step.key];
   state.wizard.answers[step.key] = selected.includes(value)
    ? selected.filter(item => item !== value)
    : [...selected,value];
  } else {
   state.wizard.answers[step.key] = value;
  }

  $$(".option",app).forEach(button => {
   const v = JSON.parse(decodeURIComponent(button.dataset.option));
   const active = step.multi
    ? state.wizard.answers[step.key].includes(v)
    : state.wizard.answers[step.key] === v;

   button.classList.toggle("selected",active);
   const icon = button.querySelector("span");
   if (icon) icon.textContent = active ? "✓" : "✦";
  });

  return;
 }

 // Chat suggestions
 const prompt = target.closest("[data-prompt]");
 if (prompt) {
  sendChat(prompt.dataset.prompt);
  return;
 }

 // Trip tabs
 const tab = target.closest("[data-trip-tab]");
 if (tab) {
  state.tripsTab = tab.dataset.tripTab;
  render();
  return;
 }

 // Wizard back
 if (target.closest("#wizardBack")) {
  if (state.wizard.step > 0) state.wizard.step--;
  render();
  return;
 }

 // Wizard next
 if (target.closest("#wizardNext")) {
  if (state.wizard.step < steps.length-1) {
   state.wizard.step++;
  } else {
   if (state.loadingPlaces && !state.places.length) {
    toast("Still finding places near you. Try again in a moment.");
    return;
   }
   state.wizard.results = tripOptions();
  }

  render();
  return;
 }

 // Restart wizard
 if (target.closest("#restartTrip")) {
  state.wizard.step = 0;
  state.wizard.results = null;
  state.wizard.answers = defaultAnswers();
  render();
 }
});

/* ================= INPUT EVENTS ================= */

app.addEventListener("input", event => {
 if (event.target.id !== "placeSearch") return;

 state.search = event.target.value;

 const list = getFilteredPlaces();
 const grid = $(".explore-grid");
 if (grid) grid.innerHTML = exploreGridHTML(list);

 const count = $("#placeCount");
 if (count) count.textContent = `${list.length} places shown.`;
});

/* ================= CHANGE EVENTS ================= */

app.addEventListener("change", event => {
 if (event.target.id === "placeSort") {
  state.sort = event.target.value;
  render();
  return;
 }

 if (event.target.matches("[data-pack]")) {
  const index = Number(event.target.dataset.pack);

  if (state.packing[index]) {
   state.packing[index].done = event.target.checked;
   saveStored(STORAGE.packing,state.packing);
   render();
  }
 }
});

/* ================= FORM EVENTS ================= */

app.addEventListener("submit", event => {
 const form = event.target;

 if (form.id === "expenseForm") {
  event.preventDefault();

  const data = new FormData(form);
  const name = String(data.get("name") || "").trim();
  const amount = Number(data.get("amount"));

  if (!name || !Number.isFinite(amount) || amount <= 0) {
   toast("Enter a valid expense and amount.");
   return;
  }

  form.reset();
  state.expenses.push({name,amount});
  saveStored(STORAGE.expenses,state.expenses);
  render();
  toast("Expense saved");
  return;
 }

 if (form.id === "packForm") {
  event.preventDefault();

  const name = String(new FormData(form).get("item") || "").trim();
  if (!name) return;

  form.reset();
  state.packing.push({name,done:false});
  saveStored(STORAGE.packing,state.packing);
  render();
  toast("Packing item added");
  return;
 }

 if (form.id === "cityForm") {
  event.preventDefault();
  searchCity(new FormData(form).get("city"));
  return;
 }

 if (form.id === "chatForm") {
  event.preventDefault();

  const message = new FormData(form).get("message");
  form.reset();
  sendChat(message);
  // keep the cursor in the chat box for the next question
  const input = $("#chatForm [name='message']");
  if (input) input.focus({preventScroll:true});
 }
});

/* ================= START WEBSITE ================= */

// Location is requested the first time the user opens Explore,
// Quick Trip, Dashboard or Travel Guide — not on the home page.
render();

})();
