import { useEffect, useMemo, useState } from "react";
import "./App.css";
import { CopyButton } from "./components/CopyButton";
import { PlatformRow } from "./components/PlatformRow";
import { SettingsPanel } from "./components/SettingsPanel";
import { loadSettings, saveSettings, Settings } from "./lib/storage";
import { tmdbSearch, tmdbExternalIds, tmdbCreateRequestToken, tmdbApproveUrl, tmdbCreateSession, tmdbSubmitRating, TmdbResult } from "./lib/tmdb";
import { postToBluesky } from "./lib/bluesky";
import {
  ReviewInput,
  WatchedAt,
  ratingStars,
  findEmDashes,
  blueskyCaption,
  ghostBody,
  letterboxdReviewText,
  letterboxdTagList,
  letterboxdSearchUrl,
  imdbSearchUrl,
  rottenTomatoesSearchUrl,
  parseImportBlock,
  ImportResult,
  formatDisplayDate,
  blueskyCreatedAt,
  ghostTitle,
  ghostTagList,
  GHOST_EDITOR_URL,
  imdbReviewsUrl,
  imdbRatingOutOf10,
  imdbDefaultReviewText,
  IMDB_REVIEW_TITLE,
  rottenTomatoesReviewText,
  metacriticSearchUrl,
  tmdbMovieUrl,
  tmdbSearchUrl,
  TMDB_REVIEW_MIN_CHARS,
  plexGuessedUrl,
  plexSearchUrl,
  plexReviewText,
  fetchPoster,
} from "./lib/format";

const RATING_OPTIONS = Array.from({ length: 10 }, (_, i) => 0.5 * (i + 1));

export default function App() {
  const [settings, setSettings] = useState<Settings>(loadSettings());
  const [showSettings, setShowSettings] = useState(false);

  const [title, setTitle] = useState("");
  const [year, setYear] = useState("");
  const [haikuLines, setHaikuLines] = useState<[string, string, string]>(["", "", ""]);
  const [rating, setRating] = useState(4.0);
  const [notes, setNotes] = useState("");
  const [watchedDate, setWatchedDate] = useState("");
  const [watchedAt, setWatchedAt] = useState<WatchedAt>("cinema");

  const [posterUrl, setPosterUrl] = useState<string | null>(null);
  const [tmdbMeta, setTmdbMeta] = useState<TmdbResult | null>(null);
  const [tmdbError, setTmdbError] = useState<string | null>(null);
  const [lookingUp, setLookingUp] = useState(false);
  const [imdbId, setImdbId] = useState<string | null>(null);

  const [imdbReviewText, setImdbReviewText] = useState("");
  const [sharedReviewOverride, setSharedReviewOverride] = useState<string | null>(null);

  const [showImport, setShowImport] = useState(false);
  const [importText, setImportText] = useState("");
  const [importError, setImportError] = useState<string | null>(null);

  const [postedGhost, setPostedGhost] = useState(false);
  const [postedLetterboxd, setPostedLetterboxd] = useState(false);
  const [postedImdb, setPostedImdb] = useState(false);
  const [postedRT, setPostedRT] = useState(false);
  const [postedMetacritic, setPostedMetacritic] = useState(false);
  const [postedTmdbReview, setPostedTmdbReview] = useState(false);
  const [postedPlex, setPostedPlex] = useState(false);

  const [tmdbAuthStatus, setTmdbAuthStatus] = useState<
    { state: "idle" } | { state: "connecting" } | { state: "error"; message: string }
  >({ state: "idle" });
  const [tmdbRatingStatus, setTmdbRatingStatus] = useState<
    { state: "idle" } | { state: "submitting" } | { state: "submitted" } | { state: "error"; message: string }
  >({ state: "idle" });

  const [blueskyStatus, setBlueskyStatus] = useState<
    | { state: "idle" }
    | { state: "posting" }
    | { state: "posted"; url: string; imageEmbedded: boolean; posterError: string | null }
    | { state: "error"; message: string }
  >({ state: "idle" });

  const [ghostDownloadError, setGhostDownloadError] = useState<string | null>(null);

  function updateSettings(next: Settings) {
    setSettings(next);
    saveSettings(next);
  }

  // TMDB redirects back here with ?approved=true&request_token=... after
  // the user approves the login on themoviedb.org. Exchange that token for
  // a permanent session_id and clean the URL up.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const approved = params.get("approved");
    const requestToken = params.get("request_token");
    if (approved === "true" && requestToken) {
      const currentSettings = loadSettings();
      if (!currentSettings.tmdbKey) {
        setTmdbAuthStatus({ state: "error", message: "TMDB key wasn't available after the redirect, try connecting again." });
      } else {
        setTmdbAuthStatus({ state: "connecting" });
        tmdbCreateSession(currentSettings.tmdbKey, requestToken).then((result) => {
          if (typeof result === "string") {
            const next = { ...currentSettings, tmdbSessionId: result };
            setSettings(next);
            saveSettings(next);
            setTmdbAuthStatus({ state: "idle" });
          } else {
            setTmdbAuthStatus({ state: "error", message: result.error });
          }
        });
      }
      const url = new URL(window.location.href);
      url.search = "";
      window.history.replaceState({}, "", url.toString());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function connectTmdbAccount() {
    if (!settings.tmdbKey) {
      setTmdbAuthStatus({ state: "error", message: "Add a TMDB API key in settings first." });
      return;
    }
    if (!settings.saveCredentials) {
      setTmdbAuthStatus({
        state: "error",
        message: "Turn on \"Remember these\" in settings first, the redirect needs the key to survive the round trip.",
      });
      return;
    }
    setTmdbAuthStatus({ state: "connecting" });
    const token = await tmdbCreateRequestToken(settings.tmdbKey);
    if (typeof token !== "string") {
      setTmdbAuthStatus({ state: "error", message: token.error });
      return;
    }
    const redirectTo = `${window.location.origin}${window.location.pathname}`;
    window.location.href = tmdbApproveUrl(token, redirectTo);
  }

  async function handleTmdbRate() {
    if (!tmdbMeta) {
      setTmdbRatingStatus({ state: "error", message: "Run the poster lookup first, the rating needs the TMDB movie id." });
      return;
    }
    if (!settings.tmdbSessionId) {
      setTmdbRatingStatus({ state: "error", message: "Connect your TMDB account first." });
      return;
    }
    const value = imdbRatingOutOf10(rating);
    const confirmed = window.confirm(`Rate "${tmdbMeta.title}" ${value}/10 on TMDB?`);
    if (!confirmed) return;

    setTmdbRatingStatus({ state: "submitting" });
    const result = await tmdbSubmitRating(settings.tmdbKey, settings.tmdbSessionId, tmdbMeta.id, value);
    if ("ok" in result) {
      setTmdbRatingStatus({ state: "submitted" });
    } else {
      setTmdbRatingStatus({ state: "error", message: result.error });
    }
  }

  function setLine(i: number, value: string) {
    setHaikuLines((prev) => {
      const copy = [...prev] as [string, string, string];
      copy[i] = value;
      return copy;
    });
  }

  async function runLookup() {
    if (!title.trim()) return;
    if (!settings.tmdbKey) {
      setTmdbError("Add a TMDB API key in settings first.");
      return;
    }
    setLookingUp(true);
    setTmdbError(null);
    setImdbId(null);
    const result = await tmdbSearch(settings.tmdbKey, title.trim(), year.trim());
    setLookingUp(false);
    if ("error" in result) {
      setTmdbError(result.error);
      setTmdbMeta(null);
      return;
    }
    setTmdbMeta(result);
    setPosterUrl(result.posterUrl);
    if (!year && result.releaseYear) setYear(result.releaseYear);
    tmdbExternalIds(settings.tmdbKey, result.id).then(setImdbId);
  }

  const input: ReviewInput = useMemo(
    () => ({ title, year, haikuLines, rating, notes, posterUrl, watchedDate, watchedAt }),
    [title, year, haikuLines, rating, notes, posterUrl, watchedDate, watchedAt]
  );

  const emDashFields: string[] = useMemo(() => {
    const flagged: string[] = [];
    if (haikuLines.some(findEmDashes)) flagged.push("haiku");
    if (findEmDashes(notes)) flagged.push("extended notes");
    return flagged;
  }, [haikuLines, notes]);

  const readyForPlatforms = title.trim() && haikuLines.every((l) => l.trim());

  // IMDb's review text is editable (needs to clear a 300-char minimum the
  // haiku alone can't reach), so it's only pre-filled once, the first time
  // there's a haiku to build from, never overwritten after that.
  useEffect(() => {
    if (readyForPlatforms && !imdbReviewText) {
      setImdbReviewText(imdbDefaultReviewText(input));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [readyForPlatforms]);

  const blueskyText = blueskyCaption(input);
  const blueskyOverLimit = blueskyText.length > 300;

  // One text for Rotten Tomatoes, Metacritic and TMDB. Follows the haiku
  // until it is edited by hand; "Reset to haiku" hands it back.
  const sharedReviewText = sharedReviewOverride ?? rottenTomatoesReviewText(input);
  const tmdbPageUrl = tmdbMeta ? tmdbMovieUrl(tmdbMeta.id, title) : tmdbSearchUrl(title);

  function openAllSearches() {
    [rottenTomatoesSearchUrl(title), metacriticSearchUrl(title), tmdbPageUrl].forEach((url) =>
      window.open(url, "_blank", "noopener,noreferrer")
    );
  }

  async function handleBlueskyPost() {
    if (!settings.blueskyHandle || !settings.blueskyAppPassword) {
      setBlueskyStatus({ state: "error", message: "Add your Bluesky handle and app password in settings first." });
      return;
    }
    const createdAt = blueskyCreatedAt(watchedDate);
    const dateLabel = new Date(createdAt).toLocaleString(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
    });
    const confirmed = window.confirm(
      `Post this to Bluesky as ${settings.blueskyHandle}, dated ${dateLabel}${
        watchedDate ? " (your watched date)" : " (no watched date set, using now)"
      }${posterUrl ? ", poster attached" : ", no poster to attach"}?\n\n${blueskyText}`
    );
    if (!confirmed) return;

    setBlueskyStatus({ state: "posting" });
    try {
      const { url, imageEmbedded, posterError } = await postToBluesky(
        settings.blueskyHandle,
        settings.blueskyAppPassword,
        blueskyText,
        "filmreviewhaiku",
        posterUrl,
        createdAt
      );
      setBlueskyStatus({ state: "posted", url, imageEmbedded, posterError });
    } catch (err) {
      setBlueskyStatus({ state: "error", message: err instanceof Error ? err.message : "Post failed." });
    }
  }

  async function downloadPoster() {
    if (!posterUrl) return;
    setGhostDownloadError(null);
    try {
      const res = await fetchPoster(posterUrl);
      if (!res.ok) throw new Error(`Fetch failed (${res.status})`);
      const blob = await res.blob();
      const objectUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = objectUrl;
      a.download = `${title || "poster"}-poster.jpg`.replace(/\s+/g, "-").toLowerCase();
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(objectUrl);
    } catch {
      setGhostDownloadError(
        "Could not download automatically. Right-click the poster preview above and choose \"Save image as\" instead."
      );
    }
  }

  function applyImportResult(result: ImportResult) {
    setTitle(result.title);
    setYear(result.year);
    setRating(result.rating);
    setHaikuLines(result.haikuLines);
    setNotes(result.notes);
    setPosterUrl(result.posterUrl);
    setWatchedDate(result.watchedDate);
    setWatchedAt(result.watchedAt);
    setTmdbMeta(null);
    setTmdbError(null);
    setImdbId(null);
  }

  function handleImport() {
    const result = parseImportBlock(importText);
    if ("error" in result) {
      setImportError(result.error);
      return;
    }
    setImportError(null);
    applyImportResult(result);
    setImportText("");
    setShowImport(false);
  }

  // Notion's "Open in Filmpost" link lands here with ?import=<encoded block>,
  // same content and parser as the paste box, just automatic. Runs once on
  // load, then strips the param so a refresh doesn't re-trigger it.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const importParam = params.get("import");
    if (importParam) {
      try {
        const decoded = decodeURIComponent(importParam);
        const result = parseImportBlock(decoded);
        if ("error" in result) {
          setImportError(`Link import failed: ${result.error}`);
          setShowImport(true);
        } else {
          applyImportResult(result);
        }
      } catch {
        setImportError("Link import failed: could not decode the data in the URL.");
        setShowImport(true);
      }
      const url = new URL(window.location.href);
      url.searchParams.delete("import");
      window.history.replaceState({}, "", url.toString());
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="app">
      <header className="app__header">
        <div>
          <h1 className="app__title">
            film<span>post</span>
          </h1>
          <p className="app__subtitle">haiku pipeline &middot; rathbone.dev</p>
        </div>
        <button className="icon-btn" onClick={() => setShowSettings(true)} aria-label="Open settings" title="Keys & credentials">
          &#9881;
        </button>
      </header>

      <section className="slate slate--import">
        <div className="import-toggle">
          <button className="btn btn--ghost" onClick={() => setShowImport((v) => !v)} type="button">
            {showImport ? "Hide import" : "Paste from Notion / Claude"}
          </button>
          {!showImport && <span className="import-toggle__hint">Or fill in the fields below by hand.</span>}
        </div>
        {showImport && (
          <div className="import-block">
            <textarea
              rows={6}
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
              placeholder={"Film Title: The Odyssey\nYear: 2026\nRating: 5.0\nHaiku: line one / line two / line three\nExtended Notes: (none)\nPoster URL: https://...\nWatched On: Cinema"}
            />
            {importError && <div className="error">{importError}</div>}
            <button className="btn" onClick={handleImport} type="button" disabled={!importText.trim()}>
              Fill in fields
            </button>
          </div>
        )}
      </section>

      <section className="slate">
        <div className="lookup-row">
          <label className="field">
            <span>Film title</span>
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="The Odyssey" />
          </label>
          <label className="field" style={{ maxWidth: 110 }}>
            <span>Year</span>
            <input value={year} onChange={(e) => setYear(e.target.value)} placeholder="2026" />
          </label>
          <button className="btn" onClick={runLookup} disabled={lookingUp || !title.trim()}>
            {lookingUp ? "Looking up..." : "Look up poster"}
          </button>
        </div>

        <label className="field" style={{ maxWidth: 220, marginBottom: 16 }}>
          <span>Watched date (Bluesky's archive date)</span>
          <input type="date" value={watchedDate} onChange={(e) => setWatchedDate(e.target.value)} />
        </label>

        <label className="field" style={{ maxWidth: 220, marginBottom: 16 }}>
          <span>Watched at</span>
          <select value={watchedAt} onChange={(e) => setWatchedAt(e.target.value as WatchedAt)}>
            <option value="cinema">Cinema</option>
            <option value="home">Home</option>
          </select>
        </label>

        {tmdbError && <div className="error">{tmdbError}</div>}

        {tmdbMeta && (
          <div className="poster-preview">
            {posterUrl && <img src={posterUrl} alt={`${tmdbMeta.title} poster`} />}
            <div className="poster-preview__meta">
              <strong>{tmdbMeta.title}</strong> ({tmdbMeta.releaseYear || "year unknown"})
              <br />
              TMDB id {tmdbMeta.id}
              {tmdbMeta.lowConfidence && (
                <>
                  <br />
                  <span style={{ color: "var(--warn)" }}>
                    Low confidence: {tmdbMeta.matchCount} results, no year given to disambiguate.
                  </span>
                </>
              )}
            </div>
          </div>
        )}

        <div className="haiku-lines">
          <span className="haiku-lines__label">Haiku</span>
          {haikuLines.map((line, i) => (
            <input
              key={i}
              value={line}
              onChange={(e) => setLine(i, e.target.value)}
              placeholder={["five syllables", "seven syllables", "five syllables"][i]}
            />
          ))}
        </div>

        <div className="slate__grid">
          <label className="field">
            <span>Extended notes (optional, used for IMDb)</span>
            <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </label>
          <label className="field">
            <span>Rating</span>
            <select value={rating} onChange={(e) => setRating(parseFloat(e.target.value))}>
              {RATING_OPTIONS.map((r) => (
                <option key={r} value={r}>
                  {r.toFixed(1)} &middot; {ratingStars(r)}
                </option>
              ))}
            </select>
          </label>
        </div>

        {emDashFields.length > 0 && (
          <div className="warning">
            Em dash found in: {emDashFields.join(", ")}. Restructure with a comma before publishing.
          </div>
        )}
      </section>

      {readyForPlatforms && (
        <>
          <p className="reel-heading">Publish &middot; frame 1 of 6</p>

          <PlatformRow frame="01" name="Ghost" status="manual">
            <p className="frame__preview">{ghostBody(input)}</p>
            <div className="frame__actions">
              <a className="link-out" href={GHOST_EDITOR_URL} target="_blank" rel="noreferrer">
                Open Ghost Admin - The Rathblog &rarr;
              </a>
              <CopyButton text={ghostTitle(input)} label="Copy title" />
              <CopyButton text={ghostBody(input)} label="Copy body" />
              <button className="btn btn--ghost" onClick={downloadPoster} type="button" disabled={!posterUrl}>
                Download poster
              </button>
              <span className="char-count">template: custom-film-review.hbs</span>
              <label className="toggle">
                <input type="checkbox" checked={postedGhost} onChange={(e) => setPostedGhost(e.target.checked)} />
                posted
              </label>
            </div>
            <div className="frame__actions">
              <span className="char-count">Tags, paste each then press Enter:</span>
              {ghostTagList(input).map((tag) => (
                <CopyButton key={tag} text={tag} label={tag} />
              ))}
            </div>
            {ghostDownloadError && <div className="error">{ghostDownloadError}</div>}
          </PlatformRow>

          <PlatformRow frame="02" name="Letterboxd" status="manual">
            <p className="frame__preview">{letterboxdReviewText(input)}</p>
            <p className="frame__helper">
              Watched {watchedDate ? formatDisplayDate(watchedDate) : "(no date set above)"} &middot; Rating{" "}
              {rating.toFixed(1)} ({ratingStars(rating)})
            </p>
            <div className="frame__actions">
              <CopyButton text={letterboxdReviewText(input)} label="Copy review text" />
              <a className="link-out" href={letterboxdSearchUrl(title)} target="_blank" rel="noreferrer">
                Open Letterboxd search &rarr;
              </a>
              <label className="toggle">
                <input
                  type="checkbox"
                  checked={postedLetterboxd}
                  onChange={(e) => setPostedLetterboxd(e.target.checked)}
                />
                posted
              </label>
            </div>
            <div className="frame__actions">
              <span className="char-count">Tags, paste each then press Enter:</span>
              {letterboxdTagList(input).map((tag) => (
                <CopyButton key={tag} text={tag} label={tag} />
              ))}
            </div>
          </PlatformRow>

          <PlatformRow
            frame="03"
            name="Bluesky"
            status={blueskyStatus.state === "posted" ? "posted" : "auto"}
          >
            <p className="frame__preview">{blueskyText}</p>
            <div className="frame__actions">
              <span className={`char-count${blueskyOverLimit ? " char-count--over" : ""}`}>
                {blueskyText.length} / 300
              </span>
              <CopyButton text={blueskyText} label="Copy caption" />
              <button
                className="btn"
                onClick={handleBlueskyPost}
                disabled={blueskyStatus.state === "posting" || blueskyOverLimit}
              >
                {blueskyStatus.state === "posting" ? "Posting..." : "Post to Bluesky"}
              </button>
            </div>
            {blueskyStatus.state === "posted" && (
              <>
                <a className="posted-note" href={blueskyStatus.url} target="_blank" rel="noreferrer">
                  Posted &middot; view on Bluesky &rarr;
                </a>
                {!blueskyStatus.imageEmbedded && posterUrl && (
                  <div className="warning">
                    Posted, but the poster couldn't be attached
                    {blueskyStatus.posterError ? `: ${blueskyStatus.posterError}` : "."}
                  </div>
                )}
              </>
            )}
            {blueskyStatus.state === "error" && <div className="error">{blueskyStatus.message}</div>}
          </PlatformRow>

          <PlatformRow frame="04" name="IMDb" status="manual">
            <p className="frame__helper">
              Rating to select: {imdbRatingOutOf10(rating)}/10 &middot; Review title: {IMDB_REVIEW_TITLE}
            </p>
            <textarea
              className="imdb-review-input"
              rows={6}
              value={imdbReviewText}
              onChange={(e) => setImdbReviewText(e.target.value)}
            />
            <p
              className={`char-count ${imdbReviewText.length >= 300 ? "char-count--good" : "char-count--warn"}`}
            >
              {imdbReviewText.length} / 300 minimum
              {imdbReviewText.length < 300 ? " — IMDb will reject it below this" : ""}
            </p>
            <div className="frame__actions">
              <CopyButton text={IMDB_REVIEW_TITLE} label="Copy review title" />
              <CopyButton text={imdbReviewText} label="Copy review text" />
              {imdbId ? (
                <a className="link-out" href={imdbReviewsUrl(imdbId)} target="_blank" rel="noreferrer">
                  Open IMDb reviews page &rarr;
                </a>
              ) : (
                <a className="link-out" href={imdbSearchUrl(title)} target="_blank" rel="noreferrer">
                  Open IMDb search (no direct match found) &rarr;
                </a>
              )}
              <label className="toggle">
                <input type="checkbox" checked={postedImdb} onChange={(e) => setPostedImdb(e.target.checked)} />
                posted
              </label>
            </div>
          </PlatformRow>

          <PlatformRow frame="05" name="Rotten Tomatoes / Metacritic / TMDB" status="manual">
            <textarea
              className="imdb-review-input"
              rows={4}
              value={sharedReviewText}
              onChange={(e) => setSharedReviewOverride(e.target.value)}
            />
            <p
              className={`char-count ${
                sharedReviewText.length >= TMDB_REVIEW_MIN_CHARS ? "char-count--good" : "char-count--warn"
              }`}
            >
              {sharedReviewText.length} / {TMDB_REVIEW_MIN_CHARS} minimum for TMDB
              {sharedReviewText.length < TMDB_REVIEW_MIN_CHARS ? ", TMDB will reject it below this" : ""}
            </p>
            <div className="frame__actions">
              <CopyButton text={sharedReviewText} label="Copy review text" />
              <button className="btn" onClick={openAllSearches} type="button" disabled={!title.trim()}>
                Open all three
              </button>
              {sharedReviewOverride !== null && (
                <button className="btn btn--ghost" onClick={() => setSharedReviewOverride(null)} type="button">
                  Reset to haiku
                </button>
              )}
            </div>

            <p className="frame__helper" style={{ marginTop: 12 }}>
              Rotten Tomatoes &middot; rating to select: {rating.toFixed(1)} ({ratingStars(rating)})
            </p>
            <div className="frame__actions">
              <a className="link-out" href={rottenTomatoesSearchUrl(title)} target="_blank" rel="noreferrer">
                Open Rotten Tomatoes search &rarr;
              </a>
              <label className="toggle">
                <input type="checkbox" checked={postedRT} onChange={(e) => setPostedRT(e.target.checked)} />
                posted
              </label>
            </div>

            <p className="frame__helper" style={{ marginTop: 12 }}>
              Metacritic &middot; My Score: {imdbRatingOutOf10(rating)}/10
            </p>
            <div className="frame__actions">
              <a className="link-out" href={metacriticSearchUrl(title)} target="_blank" rel="noreferrer">
                Open Metacritic search &rarr;
              </a>
              <label className="toggle">
                <input
                  type="checkbox"
                  checked={postedMetacritic}
                  onChange={(e) => setPostedMetacritic(e.target.checked)}
                />
                posted
              </label>
            </div>

            <p className="frame__helper" style={{ marginTop: 12 }}>
              TMDB &middot; rating to submit: {imdbRatingOutOf10(rating)}/10, this one posts through the API
            </p>
            <div className="frame__actions">
              <a className="link-out" href={tmdbPageUrl} target="_blank" rel="noreferrer">
                {tmdbMeta ? "Open TMDB movie page" : "Open TMDB search"} &rarr;
              </a>
              <label className="toggle">
                <input
                  type="checkbox"
                  checked={postedTmdbReview}
                  onChange={(e) => setPostedTmdbReview(e.target.checked)}
                />
                review posted
              </label>
              {settings.tmdbSessionId ? (
                <button
                  className="btn"
                  onClick={handleTmdbRate}
                  disabled={tmdbRatingStatus.state === "submitting" || !tmdbMeta}
                >
                  {tmdbRatingStatus.state === "submitting" ? "Rating..." : "Rate on TMDB"}
                </button>
              ) : (
                <button className="btn btn--ghost" onClick={connectTmdbAccount} disabled={tmdbAuthStatus.state === "connecting"}>
                  {tmdbAuthStatus.state === "connecting" ? "Connecting..." : "Connect TMDB account"}
                </button>
              )}
              {tmdbRatingStatus.state === "submitted" && <span className="posted-note">Rated on TMDB</span>}
            </div>
            {!tmdbMeta && <p className="char-count">Run "Look up poster" above to enable the TMDB rating button</p>}
            {tmdbAuthStatus.state === "error" && <div className="error">{tmdbAuthStatus.message}</div>}
            {tmdbRatingStatus.state === "error" && <div className="error">{tmdbRatingStatus.message}</div>}
          </PlatformRow>

          <PlatformRow frame="06" name="Plex" status="manual">
            <p className="frame__preview">{plexReviewText(input)}</p>
            <p className="frame__helper">
              Rating to select: {rating.toFixed(1)} ({ratingStars(rating)}) &middot; Plex has no API for this
              (rating catalog titles is a known broken endpoint), stays copy-paste.
            </p>
            <div className="frame__actions">
              <CopyButton text={plexReviewText(input)} label="Copy review text" />
              <a className="link-out" href={plexGuessedUrl(title, year)} target="_blank" rel="noreferrer">
                Try direct page (guess) &rarr;
              </a>
              <a className="link-out" href={plexSearchUrl(title)} target="_blank" rel="noreferrer">
                Open Plex search (if guess is wrong) &rarr;
              </a>
              <label className="toggle">
                <input type="checkbox" checked={postedPlex} onChange={(e) => setPostedPlex(e.target.checked)} />
                posted
              </label>
            </div>
          </PlatformRow>
        </>
      )}

      {showSettings && (
        <SettingsPanel settings={settings} onChange={updateSettings} onClose={() => setShowSettings(false)} />
      )}
    </div>
  );
}
