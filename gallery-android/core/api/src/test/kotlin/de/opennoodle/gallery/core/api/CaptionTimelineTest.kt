package de.opennoodle.gallery.core.api

import java.io.File
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.long
import org.junit.Assert.assertEquals
import org.junit.Test

class CaptionTimelineTest {
  @Test fun videoTitleKeepsOriginalFileBeforeDate() {
    val data = File(System.getProperty("gallery.fixtures"), "actions/video-captions.json").readText()
    val fixture = Json.parseToJsonElement(data).jsonObject
    val heading = Json.decodeFromString<VideoHeading>(fixture.getValue("heading").toString())
    assertEquals("First swim", heading.title)
    assertEquals(fixture.getValue("subtitle").jsonPrimitive.content, heading.subtitle)
  }

  @Test fun gapsBoundariesAndSeekingBack() {
    val data = File(System.getProperty("gallery.fixtures"), "actions/video-captions.json").readText()
    val fixture = Json.parseToJsonElement(data).jsonObject
    val cues = Json.decodeFromString<List<VideoCue>>(fixture.getValue("cues").toString())
    val times = fixture.getValue("positions").jsonArray.map { it.jsonPrimitive.long }
    assertEquals(fixture.getValue("expected").jsonArray.map { it.jsonPrimitive.contentOrNull }, times.map { cues.captionAt(it) })
  }
}
