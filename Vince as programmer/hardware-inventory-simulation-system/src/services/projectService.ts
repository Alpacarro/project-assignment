import type { Project } from "@/models/Project";
import { createId } from "@/utils/id";
import { nowDate } from "@/utils/date";

export function createProjectDraft(name: string, roomId: string): Project {
  return {
    id: createId("project"),
    name,
    roomId,
    createdDate: nowDate(),
    modifiedDate: nowDate()
  };
}
