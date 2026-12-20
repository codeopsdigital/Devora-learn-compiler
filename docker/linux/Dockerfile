# The shell every student gets. Deliberately busybox-based (like the buildroot
# image the in-browser v86 VM used) so lesson commands behave the same.
#
# The student has passwordless sudo, so labs can teach root-only work: users and groups,
# ownership, config files under /etc, packages, services and other users' processes.
# Containers have no network: web servers and other services are reached on localhost.
FROM alpine:3.20

RUN apk add --no-cache bash nano tree less sudo shadow procps psmisc \
        git nginx curl openssh-keygen iproute2-ss cronie figlet python3 \
    && adduser -D -s /bin/sh -h /home/student student \
    && printf 'student ALL=(ALL) NOPASSWD: ALL\nDefaults lecture=never\n' > /etc/sudoers.d/student \
    && chmod 440 /etc/sudoers.d/student \
    && sed -i 's/^worker_processes .*/worker_processes 1;/' /etc/nginx/nginx.conf \
    && printf 'export PS1="\\w $ "\nexport HOME=/home/student\ncd ~\n' > /etc/profile.d/devora.sh

# The simulated `docker` command for the Docker labs (see docker-sim.py), and a curl that can reach the
# ports its containers publish.
COPY docker-sim.py /usr/local/bin/docker
COPY curl-wrapper.sh /usr/local/bin/curl
RUN chmod 755 /usr/local/bin/docker /usr/local/bin/curl \
    && ln -s /usr/local/bin/docker /usr/local/bin/docker-compose

# An offline package repository, so `sudo apk add` works without network. It holds a few
# packages for the package management lab, signed with a key made here and thrown away.
RUN apk add --no-cache abuild \
    && arch=$(apk --print-arch) \
    && mkdir -p /opt/devora-repo/$arch && cd /opt/devora-repo/$arch \
    && apk update -q \
    && apk fetch -q -R jq htop figlet ncdu \
    && apk index -q --allow-untrusted -o APKINDEX.tar.gz *.apk \
    && abuild-keygen -a -n -q \
    && key=$(ls /root/.abuild/*.rsa) \
    && abuild-sign -q -k $key APKINDEX.tar.gz \
    && cp $key.pub /etc/apk/keys/ \
    && rm -rf /root/.abuild /var/cache/apk/* \
    && apk del -q abuild \
    && echo /opt/devora-repo > /etc/apk/repositories

USER student
WORKDIR /home/student
ENV ENV=/etc/profile.d/devora.sh TERM=xterm-256color LANG=C.UTF-8

CMD ["/bin/sh"]
