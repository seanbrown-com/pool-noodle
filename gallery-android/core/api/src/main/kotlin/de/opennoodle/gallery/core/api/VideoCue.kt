package de.opennoodle.gallery.core.api

import kotlinx.serialization.Serializable

@Serializable
data class VideoCue(val startMs: Long, val endMs: Long, val text: String)

@Serializable
data class VideoHeading(val id: String, val title: String, val name: String, val date: String) {
  val subtitle: String get() = "($name) $date".trim()
}

/** Captions are ordered by start time. End times are exclusive, even on a backward seek. */
fun List<VideoCue>.captionAt(ms: Long): String? {
  val match = binarySearchBy(ms) { it.startMs }
  val cue = getOrNull(if (match >= 0) match else -match - 2)
  return cue?.takeIf { ms < it.endMs }?.text
}
