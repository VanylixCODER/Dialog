// Links that become a GIF, picture, film or file in the chat instead of staying a link (the server has the same rule: media-links.js).
const DISCORD = /^(cdn\.discordapp\.com|media\.discordapp\.net|images-ext-\d+\.discordapp\.net)$/, DIRECT = /\.(gif|png|jpe?g|webp|avif|bmp|mp4|webm|mov|mp3|ogg|wav|m4a|opus)$/i;
const PAGES = /^((www\.)?tenor\.com\/([a-z]{2}(-[a-zA-Z]+)?\/)?view\/|(www\.)?giphy\.com\/(gifs|clips|stickers)\/)/;
export function mediaLink(s: string): string {
  const x = s.trim(); if (!/^https?:\/\/\S+$/.test(x) || x.length > 2000) return ""; let u: URL; try { u = new URL(x); } catch { return ""; }
  return DIRECT.test(u.pathname) || (DISCORD.test(u.hostname) && /^\/(ephemeral-)?attachments\/|^\/external\//.test(u.pathname)) || PAGES.test(u.hostname + u.pathname) || /^(media\d*|c)\.tenor\.com$|^(media\d*|i)\.giphy\.com$/.test(u.hostname) ? x : "";
}
