import seed from "../../data/clinics.seed.json";
import type { ClinicSource, DirectoryEntry } from "./types";

export class SeededClinicSource implements ClinicSource {
  name = "seeded";
  async list(): Promise<DirectoryEntry[]> {
    return (seed as any).clinics as DirectoryEntry[];
  }
}
