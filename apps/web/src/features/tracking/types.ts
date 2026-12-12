// Response and body types taken from the generated API schema.
import type { paths } from "@dimfall/api-client";

type Json<T> = T extends { content: { "application/json": infer B } } ? B : never;

/** The body of adding watch events. */
export type AddEventsBody = Json<NonNullable<paths["/events"]["post"]["requestBody"]>>;
/** One watch event to add. */
export type NewEvent = AddEventsBody["events"][number];
export type TitleState = Json<paths["/library/titles/{key}"]["get"]["responses"][200]>;
export type TitleView = Json<paths["/titles/{key}"]["get"]["responses"][200]>;
export type UpNext = Json<paths["/up-next"]["get"]["responses"][200]>;
export type Library = Json<paths["/library/titles"]["get"]["responses"][200]>;
export type Preferences = Json<paths["/me/preferences"]["get"]["responses"][200]>;
export type Opinion = Json<paths["/opinions/{target}"]["patch"]["responses"][200]>;
type OpinionBody = Json<NonNullable<paths["/opinions/{target}"]["patch"]["requestBody"]>>;
/** One change to a rating, reaction or review, with the time it was made (newest wins). */
export type OpinionChange = Omit<OpinionBody, "sentAt"> & { target: string };
