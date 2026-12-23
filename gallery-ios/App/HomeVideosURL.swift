import Foundation

/// Keep a reverse proxy prefix, but never transfer native login state to a browser URL.
func homeVideosURL(_ endpoint: String) -> URL? {
  guard var parts = URLComponents(string: endpoint),
        ["http", "https"].contains(parts.scheme?.lowercased() ?? ""),
        parts.host?.isEmpty == false, parts.user == nil, parts.password == nil else { return nil }
  var path = parts.percentEncodedPath
  if path.hasSuffix("/") { path.removeLast() }
  if path.hasSuffix("/api") { path.removeLast(4) }
  parts.percentEncodedPath = path + "/tv"
  parts.query = nil
  parts.fragment = nil
  return parts.url
}
