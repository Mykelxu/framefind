FROM node:22-alpine AS web
WORKDIR /app/web
COPY web/package*.json ./
RUN npm ci
COPY web ./
ENV VITE_API_MODE=live
RUN npm run build

FROM maven:3.9.9-eclipse-temurin-17 AS api
WORKDIR /app/api
COPY api/pom.xml ./
COPY proto /app/proto
COPY api/src ./src
COPY --from=web /app/web/dist ./src/main/resources/static
RUN mvn -B -DskipTests package

FROM eclipse-temurin:17-jre-alpine
RUN addgroup -S framefind && adduser -S -G framefind -u 10001 framefind \
    && mkdir /data && chown framefind:framefind /data
WORKDIR /app
COPY --from=api /app/api/target/framefind-0.1.0.jar app.jar
USER framefind
ENV HTTP_BIND=0.0.0.0 STORAGE_ROOT=/data JAVA_TOOL_OPTIONS="-Xmx256m -XX:ActiveProcessorCount=2"
EXPOSE 8081
ENTRYPOINT ["java", "-jar", "app.jar"]
