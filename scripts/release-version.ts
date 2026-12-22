/** Whether a version can be published on the site: plain MAJOR.MINOR.PATCH, no prerelease or "v". */
export const isReleaseVersion = (v: string): boolean => /^\d+\.\d+\.\d+$/.test(v);
