# POLI Data Service Docker Image
FROM node:18-alpine

# Set working directory
WORKDIR /app

# Copy package files
COPY package*.json ./

# Install dependencies
RUN npm ci --only=production

# Copy all files including CSV data
COPY . .

# Process the raw data on build
RUN node process-poli-data.js

# Expose port
EXPOSE 3050

# Start the service
CMD ["node", "server.js"]