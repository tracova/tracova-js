// Names that say so themselves, then those that do not. Only whether to
// report is decided here: Tracova has the full list, with who runs each and
// what for.
const BOT = new RegExp([
  "bot", "crawl", "spider", "scraper", "scrapy", "slurp",
  "chatgpt-user", "claude-user", "claude-web", "anthropic-ai", "perplexity-user", "mistralai-user", "meta-external", "cohere-ai",
  "googleother", "google-inspectiontool", "mediapartners-google", "chrome-lighthouse", "bingpreview", "yeti/", "qwantify",
  "screaming frog", "ahrefssiteaudit",
  "facebookexternalhit", "^whatsapp/", "skypeuripreview", "slack-imgproxy", "embedly",
  "tracova-uptime", "pingdom", "statuscake", "better uptime", "site24x7", "datadogsynthetics", "gtmetrix",
  "ia_archiver", "headlesschrome", "phantomjs", "python-", "aiohttp", "curl/", "wget/", "libwww-perl",
].join("|"), "i");

/** Whether a user agent says that it is not a person. */
export const isBot = (userAgent: string): boolean => BOT.test(userAgent.replace(/cubot/gi, "")); // a brand of phones
