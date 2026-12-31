# Android build tools that also run on ARM
FROM debian:trixie-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
        aapt apksigner zipalign openjdk-21-jdk-headless ca-certificates curl unzip \
    && rm -rf /var/lib/apt/lists/*
ENV ANDROID_JAR=/opt/android.jar R8_JAR=/opt/r8.jar
RUN curl -fsSL -o /tmp/platform.zip https://dl.google.com/android/repository/platform-34-ext7_r03.zip \
    && unzip -p /tmp/platform.zip android-34/android.jar > $ANDROID_JAR && rm /tmp/platform.zip \
    && curl -fsSL -o $R8_JAR https://dl.google.com/android/maven2/com/android/tools/r8/8.7.18/r8-8.7.18.jar
