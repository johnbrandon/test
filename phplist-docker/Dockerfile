# phpList built on top of the official PHP + Apache image.
# We pin a specific phpList release so builds are reproducible.
FROM php:8.1-apache

ARG PHPLIST_VERSION=3.6.16

# System libraries needed to compile the PHP extensions phpList uses.
RUN apt-get update && apt-get install -y --no-install-recommends \
        libpng-dev \
        libjpeg-dev \
        libfreetype6-dev \
        libzip-dev \
        libc-client-dev \
        libkrb5-dev \
        libxml2-dev \
        unzip \
        wget \
        ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# PHP extensions required/recommended by phpList.
RUN docker-php-ext-configure gd --with-freetype --with-jpeg \
    && docker-php-ext-configure imap --with-kerberos --with-imap-ssl \
    && docker-php-ext-install -j"$(nproc)" mysqli gd zip imap

# Reasonable defaults for a bulk-mail admin app.
RUN { \
        echo "memory_limit = 256M"; \
        echo "upload_max_filesize = 32M"; \
        echo "post_max_size = 32M"; \
        echo "max_execution_time = 600"; \
    } > /usr/local/etc/php/conf.d/phplist.ini

# Enable clean URLs / .htaccess overrides.
RUN a2enmod rewrite

# Download and install the pinned phpList release into the web root.
RUN wget -O /tmp/phplist.zip \
        "https://sourceforge.net/projects/phplist/files/phplist/${PHPLIST_VERSION}/phplist-${PHPLIST_VERSION}.zip/download" \
    && unzip -q /tmp/phplist.zip -d /tmp/phplist \
    && cp -r /tmp/phplist/phplist-${PHPLIST_VERSION}/public_html/lists /var/www/html/lists \
    && rm -rf /tmp/phplist /tmp/phplist.zip \
    && chown -R www-data:www-data /var/www/html/lists

# Our env-driven config overrides the shipped config.php.
COPY config/config.php /var/www/html/lists/config/config.php
RUN chown www-data:www-data /var/www/html/lists/config/config.php

EXPOSE 80
