package de.opennoodle.gallery.app

import java.net.URI

/** The browser has its own session. Forward the server and deployment prefix only. */
internal fun homeVideosUrl(endpoint: String): String? {
  val address = runCatching { URI(endpoint) }.getOrNull() ?: return null
  if (address.scheme?.lowercase() !in setOf("https", "http") || address.host == null || address.rawUserInfo != null) return null
  val prefix = address.rawPath.removeSuffix("/").removeSuffix("/api")
  return "${address.scheme}://${address.rawAuthority}$prefix/tv"
}
