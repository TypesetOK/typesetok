// Explicit list of project developer and contributors.
// Unused Base64 avatars are omitted to keep renderer.js compact (AboutModal renders names/links only).
export interface Contributor {
  login: string;
  name: string;
  nameEn?: string;
  url: string;
  /** Optional data: URI of the GitHub profile picture, or ''. */
  avatar: string;
}

export const MAIN_DEVELOPER: Contributor = {
  "login": "Amlaach",
  "name": "המלאך",
  "nameEn": "HaMalach (Amlaach)",
  "url": "https://github.com/Amlaach",
  "avatar": ""
};

export const CONTRIBUTORS: Contributor[] = [
  {
    "login": "YSmauas",
    "name": "YSmauas",
    "url": "https://github.com/YSmauas",
    "avatar": ""
  },
  {
    "login": "tsoolgee",
    "name": "צול גאה",
    "nameEn": "tsoolgee",
    "url": "https://github.com/tsoolgee",
    "avatar": ""
  },
  {
    "login": "efratElchadad",
    "name": "מוקד המערכות",
    "nameEn": "Efrat Elchadad",
    "url": "https://github.com/efratElchadad",
    "avatar": ""
  },
  {
    "login": "a0527198150-del",
    "name": "elch",
    "url": "https://github.com/a0527198150-del",
    "avatar": ""
  }
];
