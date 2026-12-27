package cz.sutu.heading

import android.content.Context
import android.hardware.GeomagneticField
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * Compass heading streamed from TYPE_ROTATION_VECTOR.
 * The listener stays registered while the app is backgrounded because the
 * location foreground service keeps the process alive; unlike activity-bound
 * sensor modules it is not paused when the lock screen is shown.
 */
class HeadingModule : Module(), SensorEventListener {
  private var sensorManager: SensorManager? = null
  private var listening = false
  private var declination = 0.0
  private var accuracy = 3
  private var lastEmit = 0L
  private val rotationMatrix = FloatArray(9)
  private val orientation = FloatArray(3)

  override fun definition() = ModuleDefinition {
    Name("SutuHeading")
    Events("headingChanged")

    Function("isAvailable") {
      val context = appContext.reactContext ?: return@Function false
      val manager = context.getSystemService(Context.SENSOR_SERVICE) as? SensorManager
      manager?.getDefaultSensor(Sensor.TYPE_ROTATION_VECTOR) != null
    }

    Function("setLocation") { latitude: Double, longitude: Double ->
      updateDeclination(latitude, longitude)
    }

    Function("start") {
      start()
    }

    Function("stop") {
      stop()
    }

    OnDestroy {
      stop()
    }
  }

  private fun updateDeclination(latitude: Double, longitude: Double) {
    declination = try {
      GeomagneticField(
        latitude.toFloat(),
        longitude.toFloat(),
        0f,
        System.currentTimeMillis()
      ).declination.toDouble()
    } catch (_: Exception) {
      0.0
    }
  }

  private fun start() {
    if (listening) return
    val context = appContext.reactContext ?: return
    val manager = context.getSystemService(Context.SENSOR_SERVICE) as? SensorManager ?: return
    val sensor = manager.getDefaultSensor(Sensor.TYPE_ROTATION_VECTOR) ?: return
    sensorManager = manager
    listening = manager.registerListener(this, sensor, SensorManager.SENSOR_DELAY_UI)
  }

  private fun stop() {
    if (!listening) return
    sensorManager?.unregisterListener(this)
    listening = false
  }

  override fun onSensorChanged(event: SensorEvent?) {
    event ?: return
    if (event.sensor.type != Sensor.TYPE_ROTATION_VECTOR) return
    val now = System.currentTimeMillis()
    if (now - lastEmit < 80) return
    lastEmit = now
    try {
      SensorManager.getRotationMatrixFromVector(rotationMatrix, event.values)
      SensorManager.getOrientation(rotationMatrix, orientation)
      val magnetic = normalize(Math.toDegrees(orientation[0].toDouble()))
      val heading = normalize(magnetic + declination)
      sendEvent(
        "headingChanged",
        mapOf(
          "heading" to heading,
          "magneticHeading" to magnetic,
          "accuracy" to accuracy
        )
      )
    } catch (_: Exception) {
      // Ignore malformed sensor frames.
    }
  }

  override fun onAccuracyChanged(sensor: Sensor?, newAccuracy: Int) {
    accuracy = newAccuracy
  }

  private fun normalize(value: Double): Double = ((value % 360.0) + 360.0) % 360.0
}
