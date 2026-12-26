import { errorDescriber } from "../ipc/ipcError";

/** What a failed library command (import, catalog, tracks, export) says. */
export const describeLibraryError = errorDescriber(
  {
    not_found: "That item was not found.",
    invalid_argument: ({ detail }) =>
      typeof detail?.field === "string" && detail.field !== ""
        ? `That request was invalid: check "${detail.field}".`
        : "That request was invalid.",
    io: "A file could not be read. Try rebuilding the catalog.",
    internal: "Something went wrong internally.",
    conflict: "This file changed elsewhere. Reload before retrying.",
    import_fit_malformed: "This FIT file is malformed and could not be imported.",
    import_gpx_malformed_xml: "This GPX file is not well-formed XML.",
    import_gpx_no_trackpoints: "This GPX file has no track points.",
    import_gpx_missing_lat_lon: "This GPX file has a track point missing latitude or longitude.",
    import_gpx_unparseable_lat_lon: "This GPX file has a track point with an unreadable coordinate.",
    import_csv_malformed: "This CSV file has a missing or malformed header, or no data rows.",
    import_not_utf8: "This file is not valid UTF-8 text.",
    parse_invalid_magic_bytes: "This file is not a recognised idl0 log.",
    parse_unsupported_schema_version: "This idl0 log uses an unsupported schema version.",
    parse_truncated_record: "This idl0 log is truncated; some data may be missing.",
    unsupported_platform: "This feature is not available on this platform.",
  },
  "Something went wrong.",
);
