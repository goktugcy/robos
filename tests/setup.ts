// Do not send integration traffic to services configured by the developer.
for (const key of [
  'MQTT_URL',
  'MQTT_PASSWORD_FILE',
  'OLLAMA_URL',
  'OLLAMA_MODEL',
  'ROBOS_VISION_URL',
  'VISION_SECRET_FILE',
  'ROBOS_QUOTA_MB',
  'ROBOS_BENCH_QUOTA_MB',
  'ROBOS_RETENTION_DAYS',
  'ROBOS_ROBOT_ADDRESS',
])
  delete process.env[key]
