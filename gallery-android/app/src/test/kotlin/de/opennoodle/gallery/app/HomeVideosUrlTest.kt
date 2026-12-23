package de.opennoodle.gallery.app

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class HomeVideosUrlTest {
  @Test fun usesTheActiveServerAndPreservesTheReverseProxyPrefix() {
    assertEquals("http://10.0.2.2:2284/tv", homeVideosUrl("http://10.0.2.2:2284/api/"))
    assertEquals("https://video.example/family/tv", homeVideosUrl("https://video.example/family/api"))
    assertEquals("https://video.example/tv", homeVideosUrl("https://video.example"))
  }

  @Test fun neverPassesCredentialsToTheBrowser() {
    assertNull(homeVideosUrl("https://user:password@video.example/api"))
    assertNull(homeVideosUrl("file:///api"))
    assertEquals("https://video.example/tv", homeVideosUrl("https://video.example/api?token=private#token"))
  }
}
