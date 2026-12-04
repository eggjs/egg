/** An application environment such as local, unittest, or prod. */
export type EnvType = string;

export interface RuntimeConfig {
  /**
   * Application name
   */
  name: string;

  /**
   * Application environment
   */
  env: EnvType;

  /**
   * Application directory
   */
  baseDir: string;
}
